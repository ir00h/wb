#![allow(unsafe_code)]

use std::ptr;
use std::sync::atomic::{AtomicUsize, Ordering};
use std::sync::mpsc::Sender;

use block2::RcBlock;
use objc2::rc::{Allocated, Retained};
use objc2::runtime::{AnyClass, AnyObject, Bool, Imp, Sel};
use objc2::{class, msg_send, sel};
use objc2_foundation::{NSData, NSPoint, NSRange, NSRect, NSString};
use tauri::webview::PlatformWebview;

use super::Placement;

const PNG_FILE_TYPE: usize = 4;
const NOT_FOUND: usize = isize::MAX.unsigned_abs();

fn view_of(platform: &PlatformWebview) -> Result<&AnyObject, String> {
    unsafe { platform.inner().cast::<AnyObject>().as_ref() }
        .ok_or_else(|| "the web view has no native view".to_owned())
}

pub fn keep_rendering_when_hidden(platform: &PlatformWebview) -> Result<(), String> {
    let view = view_of(platform)?;
    unsafe {
        let can_ignore_occlusion: bool = msg_send![
            view,
            respondsToSelector: sel!(_setWindowOcclusionDetectionEnabled:)
        ];
        if !can_ignore_occlusion {
            return Err(
                "this system's web view has no _setWindowOcclusionDetectionEnabled: selector"
                    .to_owned(),
            );
        }
        let () = msg_send![view, _setWindowOcclusionDetectionEnabled: false];
        let () = msg_send![view, viewDidUnhide];
    }
    Ok(())
}

pub fn window_number(platform: &PlatformWebview) -> Result<isize, String> {
    let window = window_of(platform)?;
    Ok(unsafe { msg_send![window, windowNumber] })
}

pub fn placement(platform: &PlatformWebview) -> Result<Placement, String> {
    let window = window_of(platform)?;
    unsafe {
        let screen: *mut AnyObject = msg_send![window, screen];
        let screen = screen.as_ref().and_then(|screen| {
            let name: *mut NSString = msg_send![screen, localizedName];
            name.as_ref().map(NSString::to_string)
        });
        Ok(Placement {
            window_number: msg_send![window, windowNumber],
            level: msg_send![window, level],
            ignores_cursor: msg_send![window, ignoresMouseEvents],
            screen,
        })
    }
}

pub fn snapshot(platform: &PlatformWebview, reply: Sender<Result<Vec<u8>, String>>) {
    let view = match view_of(platform) {
        Ok(view) => view,
        Err(error) => {
            let _ = reply.send(Err(error));
            return;
        }
    };
    let completion = RcBlock::new(move |image: *mut AnyObject, _error: *mut AnyObject| {
        let _ = reply.send(png_of(image));
    });
    unsafe {
        let () = msg_send![
            view,
            takeSnapshotWithConfiguration: ptr::null::<AnyObject>(),
            completionHandler: &*completion
        ];
    }
}

#[repr(C)]
#[derive(Clone, Copy)]
struct CgSize {
    width: f64,
    height: f64,
}

#[repr(C)]
#[derive(Clone, Copy)]
struct CgRect {
    origin: CgPoint,
    size: CgSize,
}

const ONLY_THE_GIVEN_WINDOW: u32 = 1 << 3;
const WITHOUT_FRAME_SHADOW: u32 = 1;
const AT_BEST_RESOLUTION: u32 = 1 << 3;

pub fn capture(platform: &PlatformWebview, reply: Sender<Result<Vec<u8>, String>>) {
    match window_number(platform) {
        Ok(number) => {
            std::thread::spawn(move || reply.send(composited_window(number)));
        }
        Err(error) => {
            let _ = reply.send(Err(error));
        }
    }
}

fn composited_window(number: isize) -> Result<Vec<u8>, String> {
    let id =
        u32::try_from(number).map_err(|_| format!("window number {number} is no window id"))?;
    let bounds_of_the_window = CgRect {
        origin: CgPoint {
            x: f64::INFINITY,
            y: f64::INFINITY,
        },
        size: CgSize {
            width: 0.0,
            height: 0.0,
        },
    };
    unsafe {
        let image = CGWindowListCreateImage(
            bounds_of_the_window,
            ONLY_THE_GIVEN_WINDOW,
            id,
            WITHOUT_FRAME_SHADOW | AT_BEST_RESOLUTION,
        );
        if image.is_null() {
            return Err("the window server returned no image of the window".to_owned());
        }
        let bitmap: Allocated<AnyObject> = msg_send![class!(NSBitmapImageRep), alloc];
        let bitmap: Option<Retained<AnyObject>> = msg_send![bitmap, initWithCGImage: image];
        CFRelease(image);
        let bitmap = bitmap.ok_or("the window's image is not a bitmap")?;
        let properties: *mut AnyObject = msg_send![class!(NSDictionary), dictionary];
        let png: *mut NSData = msg_send![
            &*bitmap,
            representationUsingType: PNG_FILE_TYPE,
            properties: properties
        ];
        png.as_ref()
            .map(NSData::to_vec)
            .ok_or_else(|| "the window's image could not be encoded as PNG".to_owned())
    }
}

fn png_of(image: *mut AnyObject) -> Result<Vec<u8>, String> {
    let image = unsafe { image.as_ref() }.ok_or("the web view returned no snapshot")?;
    unsafe {
        let tiff: *mut AnyObject = msg_send![image, TIFFRepresentation];
        let tiff = tiff.as_ref().ok_or("the snapshot has no TIFF data")?;
        let bitmap: *mut AnyObject = msg_send![class!(NSBitmapImageRep), imageRepWithData: tiff];
        let bitmap = bitmap
            .as_ref()
            .ok_or("the snapshot's TIFF data is not a bitmap")?;
        let properties: *mut AnyObject = msg_send![class!(NSDictionary), dictionary];
        let png: *mut NSData = msg_send![
            bitmap,
            representationUsingType: PNG_FILE_TYPE,
            properties: properties
        ];
        png.as_ref()
            .map(NSData::to_vec)
            .ok_or_else(|| "the snapshot could not be encoded as PNG".to_owned())
    }
}

pub fn terminate() {
    unsafe {
        let app: *mut AnyObject = msg_send![class!(NSApplication), sharedApplication];
        let () = msg_send![
            app,
            performSelectorOnMainThread: sel!(terminate:),
            withObject: ptr::null::<AnyObject>(),
            waitUntilDone: Bool::NO
        ];
    }
}

const KEY_DOWN: usize = 10;
const KEY_UP: usize = 11;
const SCROLL_UNIT_PIXEL: u32 = 0;

#[repr(C)]
#[derive(Clone, Copy)]
struct CgPoint {
    x: f64,
    y: f64,
}

#[link(name = "CoreGraphics", kind = "framework")]
unsafe extern "C" {
    fn CGEventCreateScrollWheelEvent2(
        source: *const std::ffi::c_void,
        units: u32,
        wheel_count: u32,
        wheel1: i32,
        wheel2: i32,
        wheel3: i32,
    ) -> *mut std::ffi::c_void;
    fn CGEventSetLocation(event: *mut std::ffi::c_void, location: CgPoint);
    fn CGEventSetFlags(event: *mut std::ffi::c_void, flags: u64);
    fn CFRelease(object: *const std::ffi::c_void);
    fn CGWindowListCreateImage(
        bounds: CgRect,
        list: u32,
        window: u32,
        options: u32,
    ) -> *mut std::ffi::c_void;
}

pub struct Key {
    pub code: u16,
    pub plain: &'static str,
    pub shifted: &'static str,
}

#[derive(Clone, Copy, PartialEq, Eq)]
pub enum KeyPhase {
    Press,
    Down,
    Up,
}

#[derive(Clone, Copy)]
pub enum MouseButton {
    Left,
    Right,
}

#[derive(Clone, Copy)]
pub enum PointerPhase {
    Down,
    Drag,
    Up,
    Move,
}

pub struct Click {
    pub x: f64,
    pub y: f64,
    pub count: isize,
}

pub struct Pointer {
    pub x: f64,
    pub y: f64,
    pub button: MouseButton,
    pub phase: PointerPhase,
    pub modifiers: usize,
}

pub struct Wheel {
    pub x: f64,
    pub y: f64,
    pub dx: i32,
    pub dy: i32,
    pub modifiers: usize,
}

fn window_of(platform: &PlatformWebview) -> Result<&AnyObject, String> {
    unsafe { platform.ns_window().cast::<AnyObject>().as_ref() }
        .ok_or_else(|| "the web view has no native window".to_owned())
}

fn content_height(window: &AnyObject) -> Result<f64, String> {
    unsafe {
        let content: *mut AnyObject = msg_send![window, contentView];
        let content = content.as_ref().ok_or("the window has no content view")?;
        let frame: NSRect = msg_send![content, frame];
        Ok(frame.size.height)
    }
}

pub fn type_text(platform: &PlatformWebview, text: &str) -> Result<(), String> {
    let view = view_of(platform)?;
    let text = NSString::from_str(text);
    let nowhere = NSRange::new(NOT_FOUND, 0);
    unsafe {
        let () = msg_send![view, insertText: &*text, replacementRange: nowhere];
    }
    Ok(())
}

pub struct Typed<'a> {
    pub characters: &'a str,
    pub unmodified: &'a str,
}

pub fn press(
    platform: &PlatformWebview,
    key: &Key,
    typed: &Typed<'_>,
    modifiers: usize,
    phase: KeyPhase,
) -> Result<(), String> {
    let view = view_of(platform)?;
    let number = window_number(platform)?;
    let characters = NSString::from_str(typed.characters);
    let unmodified = NSString::from_str(typed.unmodified);
    let kinds: &[usize] = match phase {
        KeyPhase::Press => &[KEY_DOWN, KEY_UP],
        KeyPhase::Down => &[KEY_DOWN],
        KeyPhase::Up => &[KEY_UP],
    };
    for &kind in kinds {
        unsafe {
            let event: *mut AnyObject = msg_send![
                class!(NSEvent),
                keyEventWithType: kind,
                location: NSPoint::new(0.0, 0.0),
                modifierFlags: modifiers,
                timestamp: 0.0f64,
                windowNumber: number,
                context: ptr::null::<AnyObject>(),
                characters: &*characters,
                charactersIgnoringModifiers: &*unmodified,
                isARepeat: false,
                keyCode: key.code
            ];
            let event = event.as_ref().ok_or("the system made no key event")?;
            if kind == KEY_DOWN {
                let () = msg_send![view, keyDown: event];
            } else {
                let () = msg_send![view, keyUp: event];
            }
        }
    }
    Ok(())
}

static PRESSED_BUTTONS: AtomicUsize = AtomicUsize::new(0);

extern "C-unwind" fn pressed_mouse_buttons(_class: &AnyClass, _selector: Sel) -> usize {
    PRESSED_BUTTONS.load(Ordering::SeqCst)
}

pub fn report_only_pressed_buttons_of_the_channel() -> Result<(), String> {
    let method = class!(NSEvent)
        .class_method(sel!(pressedMouseButtons))
        .ok_or("NSEvent has no pressedMouseButtons method")?;
    let replacement: extern "C-unwind" fn(&AnyClass, Sel) -> usize = pressed_mouse_buttons;
    unsafe {
        let replacement =
            std::mem::transmute::<extern "C-unwind" fn(&AnyClass, Sel) -> usize, Imp>(replacement);
        method.set_implementation(replacement);
    }
    Ok(())
}

const fn button_bit(button: MouseButton) -> usize {
    match button {
        MouseButton::Left => 1,
        MouseButton::Right => 2,
    }
}

fn hold(button: MouseButton, phase: PointerPhase) {
    match phase {
        PointerPhase::Down => {
            PRESSED_BUTTONS.fetch_or(button_bit(button), Ordering::SeqCst);
        }
        PointerPhase::Up => {
            PRESSED_BUTTONS.fetch_and(!button_bit(button), Ordering::SeqCst);
        }
        PointerPhase::Drag | PointerPhase::Move => {}
    }
}

struct MouseKind {
    code: usize,
    send: Sel,
}

fn mouse_kind(button: MouseButton, phase: PointerPhase) -> MouseKind {
    let (code, send) = match (button, phase) {
        (MouseButton::Left, PointerPhase::Down) => (1, sel!(mouseDown:)),
        (MouseButton::Left, PointerPhase::Up) => (2, sel!(mouseUp:)),
        (MouseButton::Left, PointerPhase::Drag) => (6, sel!(mouseDragged:)),
        (MouseButton::Right, PointerPhase::Down) => (3, sel!(rightMouseDown:)),
        (MouseButton::Right, PointerPhase::Up) => (4, sel!(rightMouseUp:)),
        (MouseButton::Right, PointerPhase::Drag) => (7, sel!(rightMouseDragged:)),
        (_, PointerPhase::Move) => return moved_as_a_window_that_is_not_key_takes_it(),
    };
    MouseKind { code, send }
}

fn moved_as_a_window_that_is_not_key_takes_it() -> MouseKind {
    MouseKind {
        code: 6,
        send: sel!(mouseDragged:),
    }
}

fn send_mouse(
    platform: &PlatformWebview,
    at: NSPoint,
    kind: &MouseKind,
    modifiers: usize,
    count: isize,
) -> Result<(), String> {
    let view = view_of(platform)?;
    let number = window_number(platform)?;
    unsafe {
        let event: *mut AnyObject = msg_send![
            class!(NSEvent),
            mouseEventWithType: kind.code,
            location: at,
            modifierFlags: modifiers,
            timestamp: 0.0f64,
            windowNumber: number,
            context: ptr::null::<AnyObject>(),
            eventNumber: 0isize,
            clickCount: count,
            pressure: 1.0f32
        ];
        let event = event.as_ref().ok_or("the system made no mouse event")?;
        let _: *mut AnyObject = msg_send![view, performSelector: kind.send, withObject: event];
    }
    Ok(())
}

fn in_window(platform: &PlatformWebview, x: f64, y: f64) -> Result<NSPoint, String> {
    let height = content_height(window_of(platform)?)?;
    Ok(NSPoint::new(x, height - y))
}

pub fn click(platform: &PlatformWebview, at: &Click) -> Result<(), String> {
    let location = in_window(platform, at.x, at.y)?;
    for count in 1..=at.count {
        for phase in [PointerPhase::Down, PointerPhase::Up] {
            hold(MouseButton::Left, phase);
            send_mouse(
                platform,
                location,
                &mouse_kind(MouseButton::Left, phase),
                0,
                count,
            )?;
        }
    }
    Ok(())
}

pub fn pointer(platform: &PlatformWebview, at: &Pointer) -> Result<(), String> {
    let location = in_window(platform, at.x, at.y)?;
    hold(at.button, at.phase);
    send_mouse(
        platform,
        location,
        &mouse_kind(at.button, at.phase),
        at.modifiers,
        1,
    )
}

fn as_screen_point(location: NSPoint) -> Result<CgPoint, String> {
    unsafe {
        let screens: *mut AnyObject = msg_send![class!(NSScreen), screens];
        let screens = screens.as_ref().ok_or("the system lists no screens")?;
        let primary: *mut AnyObject = msg_send![screens, firstObject];
        let primary = primary.as_ref().ok_or("the system has no primary screen")?;
        let frame: NSRect = msg_send![primary, frame];
        Ok(CgPoint {
            x: location.x,
            y: frame.size.height - location.y,
        })
    }
}

pub fn wheel(platform: &PlatformWebview, at: &Wheel) -> Result<(), String> {
    let view = view_of(platform)?;
    let global = as_screen_point(in_window(platform, at.x, at.y)?)?;
    unsafe {
        let made =
            CGEventCreateScrollWheelEvent2(ptr::null(), SCROLL_UNIT_PIXEL, 2, -at.dy, -at.dx, 0);
        if made.is_null() {
            return Err("the system made no scroll event".to_owned());
        }
        CGEventSetLocation(made, global);
        CGEventSetFlags(made, u64::try_from(at.modifiers).unwrap_or_default());
        let event: *mut AnyObject = msg_send![class!(NSEvent), eventWithCGEvent: made];
        CFRelease(made);
        let event = event.as_ref().ok_or("the system made no wheel event")?;
        let () = msg_send![view, scrollWheel: event];
    }
    Ok(())
}
