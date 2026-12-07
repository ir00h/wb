use std::collections::{BTreeMap, BTreeSet};

use serde_json::{Map, Number, Value};
use wb_model::{
    BoardConfig, BoardFile, Error, Invalid, Note, NoteId, NoteKind, Placement, SectionEntry,
    SectionId, SectionPath, Tag, UNCOLOURED_HUE, render,
};

use super::{Board, read_board_file};
use crate::canvas;
use crate::folder;
use crate::history::Moment;
use crate::lock::LockKey;

const SAVED_BY: &str = "saveBoard";
const CARDS: &str = "cards";
const SECTIONS: &str = "sections";
const VIEW: &str = "view";
const KEPT_AS_SENT: [&str; 2] = ["ui", "configSections"];
const DELETED: &str = "deleted";
const DELETED_AT: &str = "at";
const SECTION: &str = "section";
const NOTE_SECTION: &str = "noteSection";
const PLACE_KEYS: [&str; 2] = ["x", "y"];
const FRAME_KEYS: [&str; 4] = ["x", "y", "w", "h"];
const VIEW_KEYS: [&str; 3] = ["x", "y", "zoom"];
const WIDTH: &str = "w";

type Entry = Map<String, Value>;

impl Board {
    pub fn whole(&self) -> Result<Value, Error> {
        let file = read_board_file(&self.folder)?;
        let stored = |id: &str| entry_in(&file, CARDS, id);
        let mut cards = BTreeMap::new();
        for note_file in self.notes()? {
            let entry = stored(note_file.note.id.as_str());
            let mut card = card_of(&note_file.note, entry);
            if let Some(created) = self.created(&note_file).ok().flatten() {
                card.insert("created".to_owned(), number(created));
            }
            if let Some(requested) = requested_section(&note_file.note, entry) {
                card.insert("requestedSection".to_owned(), Value::String(requested));
            }
            cards.insert(note_file.note.id.to_string(), Value::Object(card));
        }
        for trashed in self.trashed()? {
            let id = trashed.note.id.to_string();
            if cards.contains_key(&id) {
                continue;
            }
            let entry = stored(&id);
            let mut card = card_of(&trashed.note, entry);
            mark_deleted(&mut card, entry);
            cards.insert(id, Value::Object(card));
        }
        for (id, entry) in entries(&file, CARDS) {
            let Some(record) = entry.get(DELETED).and_then(Value::as_object) else {
                continue;
            };
            if cards.contains_key(id) || NoteId::parse(id).is_err() {
                continue;
            }
            let mut card = recorded_card(record);
            place(&mut card, Some(entry));
            mark_deleted(&mut card, Some(entry));
            cards.insert(id.clone(), Value::Object(card));
        }
        let mut board = Map::new();
        board.insert("version".to_owned(), Value::from(file.version));
        board.insert("name".to_owned(), Value::String(file.name.clone()));
        board.insert(
            "cards".to_owned(),
            Value::Object(cards.into_iter().collect()),
        );
        board.insert(
            "sections".to_owned(),
            Value::Object(sections_of(&file, &self.config()?)),
        );
        for key in std::iter::once(VIEW).chain(KEPT_AS_SENT) {
            if let Some(value) = file.extra.get(key).filter(|value| !value.is_null()) {
                board.insert(key.to_owned(), value.clone());
            }
        }
        Ok(Value::Object(board))
    }

    pub fn save_whole(&self, content: &Value) -> Result<(), Error> {
        let saved = Saved::read(content)?;
        self.workspace
            .finish_moves_touching(&self.id)?
            .leaves_none()?;
        let on_board: BTreeMap<NoteId, Note> = self
            .notes()?
            .into_iter()
            .map(|file| (file.note.id.clone(), file.note))
            .collect();
        let in_trash: BTreeSet<NoteId> = folder::trash(&self.folder)?
            .into_iter()
            .map(|found| found.note.id)
            .collect();
        let mut written = BTreeSet::new();
        let mut trashed = BTreeSet::new();
        for card in &saved.cards {
            if card.deleted {
                if on_board.contains_key(&card.id) && self.moved_to_the_trash(&card.id)? {
                    trashed.insert(card.id.clone());
                }
                continue;
            }
            let current = match on_board.get(&card.id) {
                Some(note) => Some(note.clone()),
                None if in_trash.contains(&card.id) => {
                    self.restore_note(&card.id)?;
                    written.insert(card.id.clone());
                    Some(self.note(&card.id)?)
                }
                None => None,
            };
            match current {
                Some(note) if render(&card.note(Some(&note))) == render(&note) => {}
                Some(_) => {
                    self.change_note(&card.id, |found, _| Ok(card.note(Some(found))))?;
                    written.insert(card.id.clone());
                }
                None => {
                    self.add_note_as(&card.note(None))?;
                    written.insert(card.id.clone());
                }
            }
        }
        self.lay_out(&saved, &Written { written, trashed })?;
        self.finish_retags_unless_busy()
    }

    fn moved_to_the_trash(&self, id: &NoteId) -> Result<bool, Error> {
        match self.remove_note(id) {
            Ok(_) => Ok(true),
            Err(Error::NoteNotFound { .. }) => Ok(false),
            Err(error) => Err(error),
        }
    }

    fn lay_out(&self, saved: &Saved, notes: &Written) -> Result<(), Error> {
        let now = Moment::now().at();
        let read = read_board_file(&self.folder)?;
        let mut preview = read.clone();
        saved.lay_out(&mut preview, notes, now);
        if preview == read {
            return Ok(());
        }
        let held = self.lock(&LockKey::Config, "the board's canvas")?;
        canvas::change(&held, |file| {
            saved.lay_out(file, notes, now);
            Ok(())
        })
    }
}

struct Written {
    written: BTreeSet<NoteId>,
    trashed: BTreeSet<NoteId>,
}

fn entries<'file>(
    file: &'file BoardFile,
    key: &str,
) -> impl Iterator<Item = (&'file String, &'file Entry)> {
    file.extra
        .get(key)
        .and_then(Value::as_object)
        .into_iter()
        .flatten()
        .filter_map(|(id, entry)| Some((id, entry.as_object()?)))
}

fn entry_in<'file>(file: &'file BoardFile, key: &str, id: &str) -> Option<&'file Entry> {
    file.extra.get(key)?.get(id)?.as_object()
}

fn finite(value: Option<&Value>) -> Option<f64> {
    value
        .and_then(Value::as_f64)
        .filter(|value| value.is_finite())
}

fn text(value: Option<&Value>) -> Option<&str> {
    value.and_then(Value::as_str)
}

fn number(value: f64) -> Value {
    Number::from_f64(value).map_or(Value::Null, Value::Number)
}

fn kind_name(kind: &NoteKind) -> Option<&'static str> {
    match kind {
        NoteKind::Board => Some("board"),
        NoteKind::Image => Some("image"),
        NoteKind::Rules => Some("rules"),
        NoteKind::Plain | NoteKind::Other(_) => None,
    }
}

fn kind_named(name: &str) -> Option<NoteKind> {
    match name {
        "board" => Some(NoteKind::Board),
        "image" => Some(NoteKind::Image),
        "rules" => Some(NoteKind::Rules),
        _ => None,
    }
}

fn card_of(note: &Note, entry: Option<&Entry>) -> Entry {
    let mut card = Map::new();
    place(&mut card, entry);
    if let Some(kind) = kind_name(&note.kind) {
        card.insert("kind".to_owned(), Value::from(kind));
    }
    let tags: Vec<&str> = note.tags.iter().map(Tag::as_str).collect();
    card.insert("tags".to_owned(), Value::from(tags));
    card.insert("title".to_owned(), Value::from(note.title.as_str()));
    card.insert("body".to_owned(), Value::from(note.body.as_str()));
    card.insert("source".to_owned(), Value::from(note.source.as_str()));
    let board = note
        .board
        .as_deref()
        .or_else(|| text(entry.and_then(|entry| entry.get("board"))));
    if let Some(board) = board {
        card.insert("board".to_owned(), Value::from(board));
    }
    if !note.extra.is_empty() {
        card.insert("extra".to_owned(), pairs(&note.extra));
    }
    if let Some(stack) = &note.placement.stack {
        card.insert("stack".to_owned(), Value::from(stack.as_str()));
    }
    if let Some(order) = note.placement.order {
        card.insert("order".to_owned(), number(order));
    }
    if let Some(path) = &note.placement.section {
        card.insert("sectionPath".to_owned(), Value::String(path.to_string()));
    }
    card
}

fn pairs(extra: &[(String, String)]) -> Value {
    Value::Array(
        extra
            .iter()
            .map(|(key, value)| Value::from(vec![key.as_str(), value.as_str()]))
            .collect(),
    )
}

fn is_placed(entry: Option<&Entry>) -> bool {
    entry.is_some_and(|entry| {
        PLACE_KEYS
            .iter()
            .all(|key| finite(entry.get(*key)).is_some())
    })
}

fn place(card: &mut Entry, entry: Option<&Entry>) {
    let placed = entry.filter(|entry| is_placed(Some(entry)));
    for key in PLACE_KEYS {
        let at = placed.and_then(|entry| entry.get(key)).cloned();
        card.insert(key.to_owned(), at.unwrap_or_else(|| Value::from(0)));
    }
    if placed.is_none() {
        card.insert("unplaced".to_owned(), Value::Bool(true));
    }
    let Some(entry) = entry else {
        return;
    };
    if finite(entry.get(WIDTH)).is_some() {
        card.insert(
            WIDTH.to_owned(),
            entry.get(WIDTH).cloned().unwrap_or_default(),
        );
    }
    if let Some(section) = text(entry.get(SECTION)).filter(|id| SectionId::parse(id).is_ok()) {
        card.insert(SECTION.to_owned(), Value::from(section));
    }
}

fn mark_deleted(card: &mut Entry, entry: Option<&Entry>) {
    card.insert("deleted".to_owned(), Value::Bool(true));
    let at = entry
        .and_then(|entry| entry.get(DELETED))
        .and_then(|record| finite(record.get(DELETED_AT)));
    if let Some(at) = at {
        card.insert("deletedAt".to_owned(), number(at));
    }
}

fn recorded_card(record: &Entry) -> Entry {
    let mut card = Map::new();
    if let Some(kind) = text(record.get("kind")).filter(|kind| kind_named(kind).is_some()) {
        card.insert("kind".to_owned(), Value::from(kind));
    }
    let tags = Tag::list(&strings(record.get("tags")));
    let tags: Vec<&str> = tags.iter().map(Tag::as_str).collect();
    card.insert("tags".to_owned(), Value::from(tags));
    for key in ["title", "body", "source"] {
        card.insert(
            key.to_owned(),
            Value::from(text(record.get(key)).unwrap_or_default()),
        );
    }
    let extra = read_pairs(record.get("extra"));
    if !extra.is_empty() {
        card.insert("extra".to_owned(), pairs(&extra));
    }
    card
}

fn strings(value: Option<&Value>) -> Vec<String> {
    value
        .and_then(Value::as_array)
        .into_iter()
        .flatten()
        .filter_map(Value::as_str)
        .map(str::to_owned)
        .collect()
}

fn read_pairs(value: Option<&Value>) -> Vec<(String, String)> {
    value
        .and_then(Value::as_array)
        .into_iter()
        .flatten()
        .filter_map(|pair| match pair.as_array()?.as_slice() {
            [key, value] => Some((key.as_str()?.to_owned(), value.as_str()?.to_owned())),
            _ => None,
        })
        .collect()
}

fn requested_section(note: &Note, entry: Option<&Entry>) -> Option<String> {
    let in_file = note.placement.section.as_ref().map(ToString::to_string);
    if !is_placed(entry) {
        return in_file;
    }
    let written = text(entry?.get(NOTE_SECTION))?;
    let in_file = in_file.unwrap_or_default();
    (written != in_file).then_some(in_file)
}

fn sections_of(file: &BoardFile, config: &BoardConfig) -> Entry {
    let listed: BTreeMap<&str, &SectionEntry> = config
        .section_entries()
        .iter()
        .map(|entry| (entry.id.as_str(), entry))
        .collect();
    let mut sections = Map::new();
    for (id, entry) in entries(file, SECTIONS) {
        if !FRAME_KEYS
            .iter()
            .all(|key| finite(entry.get(*key)).is_some())
        {
            continue;
        }
        let config = listed.get(id.as_str()).copied();
        let mut section = Map::new();
        let name = text(entry.get("name")).or(config.map(|listed| listed.name.as_str()));
        section.insert("name".to_owned(), Value::from(name.unwrap_or_default()));
        let note = text(entry.get("note")).or(config.map(|listed| listed.note.as_str()));
        section.insert("note".to_owned(), Value::from(note.unwrap_or_default()));
        let parent =
            text(entry.get("parent")).or(config.and_then(|listed| listed.parent.as_deref()));
        if let Some(parent) = parent {
            section.insert("parent".to_owned(), Value::from(parent));
        }
        let hue = match entry.get("hue").filter(|hue| finite(Some(hue)).is_some()) {
            Some(hue) => hue.clone(),
            None => config
                .and_then(|listed| listed.hue.clone())
                .map_or_else(|| number(UNCOLOURED_HUE), Value::Number),
        };
        section.insert("hue".to_owned(), hue);
        for key in FRAME_KEYS {
            section.insert(key.to_owned(), entry.get(key).cloned().unwrap_or_default());
        }
        sections.insert(id.clone(), Value::Object(section));
    }
    sections
}

struct SavedCard {
    id: NoteId,
    at: [f64; 2],
    width: Option<f64>,
    unplaced: bool,
    deleted: bool,
    deleted_at: Option<f64>,
    section: Option<SectionId>,
    kind: Option<NoteKind>,
    tags: Vec<String>,
    title: String,
    body: String,
    source: String,
    board: Option<String>,
    extra: Vec<(String, String)>,
    stack: Option<String>,
    order: Option<f64>,
    section_path: Option<SectionPath>,
}

impl SavedCard {
    fn note(&self, kept: Option<&Note>) -> Note {
        let kind = match (&self.kind, kept.map(|note| &note.kind)) {
            (Some(kind), _) => kind.clone(),
            (None, Some(other @ NoteKind::Other(_))) => other.clone(),
            (None, _) => NoteKind::Plain,
        };
        Note {
            id: self.id.clone(),
            kind,
            placement: Placement {
                section: self.section_path.clone(),
                stack: self.stack.clone(),
                order: self.order,
            },
            tags: Tag::list(&self.tags),
            source: self.source.clone(),
            board: self.board.clone(),
            extra: self.extra.clone(),
            title: self.title.clone(),
            body: self.body.clone(),
        }
    }

    fn section_line(&self) -> String {
        self.section_path
            .as_ref()
            .map(ToString::to_string)
            .unwrap_or_default()
    }
}

struct SavedSection {
    id: SectionId,
    name: String,
    note: String,
    parent: Option<String>,
    hue: Option<f64>,
    frame: [f64; 4],
}

struct Saved {
    version: Option<u32>,
    cards: Vec<SavedCard>,
    sections: Option<Vec<SavedSection>>,
    view: Option<Entry>,
    kept: Vec<(&'static str, Value)>,
}

fn misfit(message: String) -> Error {
    Error::BadCall {
        call: SAVED_BY.to_owned(),
        message,
    }
}

fn object<'content>(value: Option<&'content Value>, what: &str) -> Result<&'content Entry, Error> {
    match value {
        Some(Value::Object(entry)) => Ok(entry),
        None | Some(Value::Null) => Err(misfit(format!("the board has no {what}"))),
        Some(_) => Err(misfit(format!("the {what} of the board is not an object"))),
    }
}

fn is_set(entry: &Entry, key: &str) -> bool {
    entry.get(key).and_then(Value::as_bool).unwrap_or(false)
}

fn filled(value: Option<&Value>) -> Option<String> {
    text(value)
        .filter(|value| !value.is_empty())
        .map(str::to_owned)
}

impl Saved {
    fn read(content: &Value) -> Result<Saved, Error> {
        let board = object(Some(content), "content")?;
        let mut cards = Vec::new();
        for (id, card) in object(board.get(CARDS), CARDS)? {
            let card = object(Some(card), &format!("card {id}"))?;
            if !is_set(card, "copying") {
                cards.push(read_card(id, card)?);
            }
        }
        let sections = match board.get(SECTIONS) {
            None => None,
            sent => Some(
                object(sent, SECTIONS)?
                    .iter()
                    .map(|(id, section)| {
                        read_section(id, object(Some(section), &format!("section {id}"))?)
                    })
                    .collect::<Result<Vec<_>, Error>>()?,
            ),
        };
        Ok(Saved {
            version: board
                .get("version")
                .and_then(Value::as_u64)
                .and_then(|version| u32::try_from(version).ok()),
            cards,
            sections,
            view: board.get(VIEW).and_then(Value::as_object).cloned(),
            kept: KEPT_AS_SENT
                .iter()
                .filter_map(|key| {
                    Some((
                        *key,
                        board.get(*key).filter(|value| !value.is_null())?.clone(),
                    ))
                })
                .collect(),
        })
    }

    fn lay_out(&self, file: &mut BoardFile, notes: &Written, now: f64) {
        if let Some(version) = self.version {
            file.version = version;
        }
        let Some(cards) = object_at(&mut file.extra, CARDS) else {
            return;
        };
        for card in &self.cards {
            let stored = cards.get(card.id.as_str()).is_some_and(Value::is_object);
            if card.unplaced || (card.deleted && !stored) {
                continue;
            }
            let Some(entry) = object_at(cards, card.id.as_str()) else {
                continue;
            };
            for (key, value) in PLACE_KEYS.iter().zip(card.at) {
                set_number(entry, key, value);
            }
            match card.width {
                Some(width) => set_number(entry, WIDTH, width),
                None => {
                    entry.shift_remove(WIDTH);
                }
            }
            if card.deleted {
                if notes.trashed.contains(&card.id) && !entry.contains_key(DELETED) {
                    let mut record = Map::new();
                    record.insert(
                        DELETED_AT.to_owned(),
                        number(card.deleted_at.unwrap_or(now)),
                    );
                    entry.insert(DELETED.to_owned(), Value::Object(record));
                }
                continue;
            }
            entry.shift_remove(DELETED);
            let moved = set_text(entry, SECTION, card.section.as_ref().map(SectionId::as_str));
            if moved || notes.written.contains(&card.id) {
                set_text(entry, NOTE_SECTION, Some(&card.section_line()));
            }
        }
        if let Some(sent) = &self.sections {
            lay_out_sections(file, sent);
        }
        if let Some(view) = &self.view
            && let Some(entry) = object_at(&mut file.extra, VIEW)
        {
            for key in VIEW_KEYS {
                if let Some(value) = finite(view.get(key)) {
                    set_number(entry, key, value);
                }
            }
        }
        for (key, value) in &self.kept {
            if !file
                .extra
                .get(*key)
                .is_some_and(|stored| same_json(stored, value))
            {
                file.extra.insert((*key).to_owned(), value.clone());
            }
        }
    }
}

fn lay_out_sections(file: &mut BoardFile, sent: &[SavedSection]) {
    let Some(sections) = object_at(&mut file.extra, SECTIONS) else {
        return;
    };
    sections.retain(|id, _| sent.iter().any(|kept| kept.id.as_str() == id));
    for section in sent {
        let Some(entry) = object_at(sections, section.id.as_str()) else {
            continue;
        };
        set_text(entry, "name", Some(&section.name));
        if text(entry.get("note")).unwrap_or_default() != section.note {
            entry.insert("note".to_owned(), Value::from(section.note.as_str()));
        }
        set_text(entry, "parent", section.parent.as_deref());
        if let Some(hue) = section.hue {
            set_number(entry, "hue", hue);
        }
        for (key, value) in FRAME_KEYS.iter().zip(section.frame) {
            set_number(entry, key, value);
        }
    }
}

fn read_card(id: &str, card: &Entry) -> Result<SavedCard, Error> {
    let id = NoteId::parse(id)
        .map_err(|error| misfit(format!("the card id `{id}` is not a note id: {error}")))?;
    let mut at = [0.0; 2];
    for (slot, key) in at.iter_mut().zip(PLACE_KEYS) {
        *slot = finite(card.get(key)).ok_or_else(|| Error::Invalid {
            problem: Invalid::Position { note: id.clone() },
        })?;
    }
    Ok(SavedCard {
        at,
        width: finite(card.get(WIDTH)),
        unplaced: is_set(card, "unplaced"),
        deleted: is_set(card, "deleted"),
        deleted_at: finite(card.get("deletedAt")),
        section: text(card.get(SECTION)).and_then(|section| SectionId::parse(section).ok()),
        kind: text(card.get("kind")).and_then(kind_named),
        tags: strings(card.get("tags")),
        title: text(card.get("title")).unwrap_or_default().to_owned(),
        body: text(card.get("body")).unwrap_or_default().to_owned(),
        source: text(card.get("source")).unwrap_or_default().to_owned(),
        board: filled(card.get("board")),
        extra: read_pairs(card.get("extra")),
        stack: filled(card.get("stack")),
        order: finite(card.get("order")),
        section_path: text(card.get("sectionPath")).and_then(SectionPath::parse),
        id,
    })
}

fn read_section(id: &str, section: &Entry) -> Result<SavedSection, Error> {
    let id = SectionId::parse(id).map_err(|error| {
        misfit(format!(
            "the section id `{id}` is not a section id: {error}"
        ))
    })?;
    let mut frame = [0.0; 4];
    for (slot, key) in frame.iter_mut().zip(FRAME_KEYS) {
        *slot = finite(section.get(key)).ok_or_else(|| Error::Invalid {
            problem: Invalid::Frame {
                section: id.clone(),
            },
        })?;
    }
    Ok(SavedSection {
        name: text(section.get("name")).unwrap_or_default().to_owned(),
        note: text(section.get("note")).unwrap_or_default().to_owned(),
        parent: filled(section.get("parent")),
        hue: finite(section.get("hue")),
        frame,
        id,
    })
}

fn object_at<'map>(map: &'map mut Entry, key: &str) -> Option<&'map mut Entry> {
    let value = map
        .entry(key.to_owned())
        .or_insert_with(|| Value::Object(Map::new()));
    if !value.is_object() {
        *value = Value::Object(Map::new());
    }
    value.as_object_mut()
}

fn set_number(entry: &mut Entry, key: &str, value: f64) {
    if finite(entry.get(key)) != Some(value) {
        entry.insert(key.to_owned(), number(value));
    }
}

fn set_text(entry: &mut Entry, key: &str, value: Option<&str>) -> bool {
    if text(entry.get(key)) == value && (value.is_some() || !entry.contains_key(key)) {
        return false;
    }
    match value {
        Some(value) => entry.insert(key.to_owned(), Value::from(value)),
        None => entry.shift_remove(key),
    };
    true
}

fn same_json(a: &Value, b: &Value) -> bool {
    match (a, b) {
        (Value::Number(a), Value::Number(b)) => a.as_f64() == b.as_f64(),
        (Value::Array(a), Value::Array(b)) => {
            a.len() == b.len() && a.iter().zip(b).all(|(a, b)| same_json(a, b))
        }
        (Value::Object(a), Value::Object(b)) => {
            a.len() == b.len()
                && a.iter()
                    .all(|(key, a)| b.get(key).is_some_and(|b| same_json(a, b)))
        }
        _ => a == b,
    }
}
