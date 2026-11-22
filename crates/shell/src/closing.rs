use std::sync::atomic::{AtomicU64, AtomicUsize, Ordering};
use std::sync::{Arc, Mutex, MutexGuard, PoisonError};
use std::time::Duration;

use wb_model::CloseAnswer;

pub const WINDOW_ANSWER_LIMIT: Duration = Duration::from_secs(10);
const IN_FLIGHT_POLL: Duration = Duration::from_millis(20);

pub enum ExitRequest {
    Allow,
    Prevent,
}

#[derive(Debug, PartialEq, Eq)]
pub enum TerminateReply {
    Now,
    Later,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Settle {
    Exit,
    ReplyToTerminate(bool),
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
enum Phase {
    Open,
    Asked { ask: u64, terminate_waits: bool },
    Leaving { terminate_waits: bool },
    Left,
}

pub struct Closing {
    ask: Box<dyn Fn() + Send + Sync>,
    settle: Box<dyn Fn(Settle) + Send + Sync>,
    answer_limit: Duration,
    phase: Mutex<Phase>,
    asks: AtomicU64,
    in_flight: AtomicUsize,
}

pub struct InFlight<'a>(&'a AtomicUsize);

impl Drop for InFlight<'_> {
    fn drop(&mut self) {
        self.0.fetch_sub(1, Ordering::SeqCst);
    }
}

impl Closing {
    pub fn new(
        ask: impl Fn() + Send + Sync + 'static,
        settle: impl Fn(Settle) + Send + Sync + 'static,
        answer_limit: Duration,
    ) -> Arc<Closing> {
        Arc::new(Closing {
            ask: Box::new(ask),
            settle: Box::new(settle),
            answer_limit,
            phase: Mutex::new(Phase::Open),
            asks: AtomicU64::new(0),
            in_flight: AtomicUsize::new(0),
        })
    }

    pub fn operation(&self) -> InFlight<'_> {
        self.in_flight.fetch_add(1, Ordering::SeqCst);
        InFlight(&self.in_flight)
    }

    fn phase(&self) -> MutexGuard<'_, Phase> {
        self.phase.lock().unwrap_or_else(PoisonError::into_inner)
    }

    fn idle(&self) -> bool {
        self.in_flight.load(Ordering::SeqCst) == 0
    }

    pub fn exit_requested(self: &Arc<Self>) -> ExitRequest {
        let mut phase = self.phase();
        match *phase {
            Phase::Open | Phase::Asked { .. } => {
                drop(phase);
                self.ask_window();
                ExitRequest::Prevent
            }
            Phase::Leaving { .. } => ExitRequest::Prevent,
            Phase::Left if self.idle() => ExitRequest::Allow,
            Phase::Left => {
                *phase = Phase::Leaving {
                    terminate_waits: false,
                };
                drop(phase);
                self.drain_in_the_background();
                ExitRequest::Prevent
            }
        }
    }

    pub fn terminate_requested(self: &Arc<Self>) -> TerminateReply {
        let mut phase = self.phase();
        match *phase {
            Phase::Open | Phase::Asked { .. } => {
                drop(phase);
                self.ask(true);
                TerminateReply::Later
            }
            Phase::Leaving { .. } => {
                *phase = Phase::Leaving {
                    terminate_waits: true,
                };
                TerminateReply::Later
            }
            Phase::Left if self.idle() => TerminateReply::Now,
            Phase::Left => {
                *phase = Phase::Leaving {
                    terminate_waits: true,
                };
                drop(phase);
                self.drain_in_the_background();
                TerminateReply::Later
            }
        }
    }

    pub fn ask_window(self: &Arc<Self>) {
        self.ask(false);
    }

    fn ask(self: &Arc<Self>, terminate: bool) {
        let mut phase = self.phase();
        let started = match *phase {
            Phase::Open => {
                let ask = self.asks.fetch_add(1, Ordering::SeqCst);
                *phase = Phase::Asked {
                    ask,
                    terminate_waits: terminate,
                };
                Some(ask)
            }
            Phase::Asked {
                ask,
                terminate_waits,
            } => {
                *phase = Phase::Asked {
                    ask,
                    terminate_waits: terminate_waits || terminate,
                };
                None
            }
            Phase::Leaving { .. } | Phase::Left => return,
        };
        drop(phase);
        if let Some(ask) = started {
            let closing = Arc::clone(self);
            std::thread::spawn(move || {
                std::thread::sleep(closing.answer_limit);
                closing.unanswered(ask);
            });
        }
        (self.ask)();
    }

    fn unanswered(&self, unanswered: u64) {
        let mut phase = self.phase();
        if let Phase::Asked {
            ask,
            terminate_waits,
        } = *phase
            && ask == unanswered
        {
            *phase = Phase::Leaving { terminate_waits };
            drop(phase);
            self.drain();
        }
    }

    pub fn answer(&self, answer: CloseAnswer) {
        let mut phase = self.phase();
        match (*phase, answer) {
            (Phase::Open, CloseAnswer::Leave) => {
                *phase = Phase::Leaving {
                    terminate_waits: false,
                };
                drop(phase);
                self.drain();
            }
            (
                Phase::Asked {
                    terminate_waits, ..
                },
                CloseAnswer::Leave,
            ) => {
                *phase = Phase::Leaving { terminate_waits };
                drop(phase);
                self.drain();
            }
            (
                Phase::Asked {
                    terminate_waits, ..
                },
                CloseAnswer::Stay,
            ) => {
                *phase = Phase::Open;
                drop(phase);
                if terminate_waits {
                    (self.settle)(Settle::ReplyToTerminate(false));
                }
            }
            (Phase::Open, CloseAnswer::Stay)
            | (Phase::Leaving { .. } | Phase::Left, CloseAnswer::Leave | CloseAnswer::Stay) => {}
        }
    }

    fn drain_in_the_background(self: &Arc<Self>) {
        let closing = Arc::clone(self);
        std::thread::spawn(move || closing.drain());
    }

    fn drain(&self) {
        while !self.idle() {
            std::thread::sleep(IN_FLIGHT_POLL);
        }
        let mut phase = self.phase();
        let Phase::Leaving { terminate_waits } = *phase else {
            return;
        };
        *phase = Phase::Left;
        drop(phase);
        (self.settle)(if terminate_waits {
            Settle::ReplyToTerminate(true)
        } else {
            Settle::Exit
        });
    }
}

#[cfg(test)]
mod tests {
    use std::sync::atomic::{AtomicUsize, Ordering};
    use std::sync::{Arc, Mutex, PoisonError};
    use std::time::Duration;

    use wb_model::CloseAnswer;

    use super::{Closing, ExitRequest, Settle, TerminateReply, WINDOW_ANSWER_LIMIT};

    const ANSWER_LIMIT: Duration = Duration::from_millis(100);

    fn counted() -> (Arc<AtomicUsize>, impl Fn() + Send + Sync + 'static) {
        let count = Arc::new(AtomicUsize::new(0));
        let counter = Arc::clone(&count);
        (count, move || {
            counter.fetch_add(1, Ordering::SeqCst);
        })
    }

    #[derive(Clone, Default)]
    struct Settled(Arc<Mutex<Vec<Settle>>>);

    impl Settled {
        fn signal(&self) -> impl Fn(Settle) + Send + Sync + 'static {
            let settled = self.clone();
            move |settle| {
                settled
                    .0
                    .lock()
                    .unwrap_or_else(PoisonError::into_inner)
                    .push(settle);
            }
        }

        fn wait_for_one(&self, limit: Duration) -> Vec<Settle> {
            let deadline = std::time::Instant::now() + limit;
            while self
                .0
                .lock()
                .unwrap_or_else(PoisonError::into_inner)
                .is_empty()
                && std::time::Instant::now() < deadline
            {
                std::thread::sleep(Duration::from_millis(5));
            }
            self.take()
        }

        fn take(&self) -> Vec<Settle> {
            std::mem::take(&mut *self.0.lock().unwrap_or_else(PoisonError::into_inner))
        }
    }

    #[test]
    fn a_request_to_quit_asks_the_window_and_waits_for_its_answer() {
        let (asked, ask) = counted();
        let settled = Settled::default();
        let closing = Closing::new(ask, settled.signal(), WINDOW_ANSWER_LIMIT);
        assert!(matches!(closing.exit_requested(), ExitRequest::Prevent));
        assert_eq!(asked.load(Ordering::SeqCst), 1);
        closing.answer(CloseAnswer::Stay);
        assert_eq!(settled.take(), []);
        assert!(matches!(closing.exit_requested(), ExitRequest::Prevent));
        closing.answer(CloseAnswer::Leave);
        assert_eq!(settled.take(), [Settle::Exit]);
        assert!(matches!(closing.exit_requested(), ExitRequest::Allow));
    }

    #[test]
    fn the_app_does_not_exit_while_an_operation_is_in_flight() {
        let (_, ask) = counted();
        let settled = Settled::default();
        let closing = Closing::new(ask, settled.signal(), ANSWER_LIMIT);
        let in_flight = closing.operation();
        let leaving = {
            let closing = Arc::clone(&closing);
            std::thread::spawn(move || closing.answer(CloseAnswer::Leave))
        };
        std::thread::sleep(Duration::from_secs(6));
        assert_eq!(settled.take(), []);
        assert!(matches!(closing.exit_requested(), ExitRequest::Prevent));
        drop(in_flight);
        leaving.join().expect("left");
        assert!(settled.take().contains(&Settle::Exit));
        assert!(matches!(closing.exit_requested(), ExitRequest::Allow));
    }

    #[test]
    fn the_app_stays_after_the_window_answered_stay() {
        let (_, ask) = counted();
        let settled = Settled::default();
        let closing = Closing::new(ask, settled.signal(), ANSWER_LIMIT);
        assert!(matches!(closing.exit_requested(), ExitRequest::Prevent));
        closing.answer(CloseAnswer::Stay);
        std::thread::sleep(ANSWER_LIMIT * 3);
        assert_eq!(settled.take(), []);
    }

    #[test]
    fn the_app_leaves_when_the_window_gives_no_answer() {
        let (_, ask) = counted();
        let settled = Settled::default();
        let closing = Closing::new(ask, settled.signal(), ANSWER_LIMIT);
        assert!(matches!(closing.exit_requested(), ExitRequest::Prevent));
        std::thread::sleep(ANSWER_LIMIT * 3);
        assert_eq!(settled.take(), [Settle::Exit]);
    }

    #[test]
    fn a_terminate_request_is_answered_once_the_window_has_answered() {
        let (asked, ask) = counted();
        let settled = Settled::default();
        let closing = Closing::new(ask, settled.signal(), WINDOW_ANSWER_LIMIT);
        assert_eq!(closing.terminate_requested(), TerminateReply::Later);
        assert_eq!(asked.load(Ordering::SeqCst), 1);
        closing.answer(CloseAnswer::Stay);
        assert_eq!(settled.take(), [Settle::ReplyToTerminate(false)]);
        assert_eq!(closing.terminate_requested(), TerminateReply::Later);
        closing.answer(CloseAnswer::Leave);
        assert_eq!(settled.take(), [Settle::ReplyToTerminate(true)]);
        assert_eq!(closing.terminate_requested(), TerminateReply::Now);
        assert_eq!(settled.take(), []);
    }

    #[test]
    fn the_app_settles_once_when_the_window_answers_leave_twice() {
        let (_, ask) = counted();
        let settled = Settled::default();
        let closing = Closing::new(ask, settled.signal(), WINDOW_ANSWER_LIMIT);
        assert_eq!(closing.terminate_requested(), TerminateReply::Later);
        closing.answer(CloseAnswer::Leave);
        closing.answer(CloseAnswer::Leave);
        closing.answer(CloseAnswer::Stay);
        assert_eq!(settled.take(), [Settle::ReplyToTerminate(true)]);
    }

    #[test]
    fn a_terminate_request_after_the_app_left_is_answered_once_its_operation_ends() {
        let (_, ask) = counted();
        let settled = Settled::default();
        let closing = Closing::new(ask, settled.signal(), WINDOW_ANSWER_LIMIT);
        closing.answer(CloseAnswer::Leave);
        assert_eq!(settled.take(), [Settle::Exit]);
        let in_flight = closing.operation();
        assert_eq!(closing.terminate_requested(), TerminateReply::Later);
        drop(in_flight);
        assert_eq!(
            settled.wait_for_one(ANSWER_LIMIT * 10),
            [Settle::ReplyToTerminate(true)]
        );
    }

    #[test]
    fn a_request_after_a_stay_is_asked_again_and_the_second_stay_holds() {
        let (asked, ask) = counted();
        let settled = Settled::default();
        let closing = Closing::new(ask, settled.signal(), ANSWER_LIMIT);
        closing.ask_window();
        closing.answer(CloseAnswer::Stay);
        closing.ask_window();
        assert_eq!(asked.load(Ordering::SeqCst), 2);
        closing.answer(CloseAnswer::Stay);
        std::thread::sleep(ANSWER_LIMIT * 3);
        assert_eq!(settled.take(), []);
    }

    #[test]
    fn a_terminate_request_while_the_app_waits_to_leave_is_answered_when_it_leaves() {
        let (_, ask) = counted();
        let settled = Settled::default();
        let closing = Closing::new(ask, settled.signal(), WINDOW_ANSWER_LIMIT);
        let in_flight = closing.operation();
        let leaving = {
            let closing = Arc::clone(&closing);
            std::thread::spawn(move || closing.answer(CloseAnswer::Leave))
        };
        std::thread::sleep(ANSWER_LIMIT);
        assert_eq!(closing.terminate_requested(), TerminateReply::Later);
        assert_eq!(settled.take(), []);
        drop(in_flight);
        leaving.join().expect("left");
        assert_eq!(settled.take(), [Settle::ReplyToTerminate(true)]);
    }
}
