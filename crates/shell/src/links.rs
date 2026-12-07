use std::ffi::OsStr;
use std::io;
use std::process::{Command, ExitStatus};

use wb_model::Error;

const OPENED_BY: &str = "openLink";
const SCHEMES: [&str; 3] = ["http:", "https:", "mailto:"];

pub type Run = dyn Fn(&mut Command) -> io::Result<ExitStatus> + Send + Sync;

pub fn with_the_system(command: &mut Command) -> io::Result<ExitStatus> {
    command.status()
}

#[cfg(target_os = "macos")]
fn opener(target: &OsStr) -> Command {
    let mut command = Command::new("open");
    command.arg(target);
    command
}

#[cfg(target_os = "windows")]
fn opener(target: &OsStr) -> Command {
    let mut command = Command::new("explorer");
    command.arg(target);
    command
}

#[cfg(not(any(target_os = "macos", target_os = "windows")))]
fn opener(target: &OsStr) -> Command {
    let mut command = Command::new("xdg-open");
    command.arg(target);
    command
}

fn refused(message: String) -> Error {
    Error::BadCall {
        call: OPENED_BY.to_owned(),
        message,
    }
}

pub fn open(address: &str, run: &Run) -> Result<(), Error> {
    let opens = SCHEMES.iter().any(|scheme| {
        address
            .get(..scheme.len())
            .is_some_and(|start| start.eq_ignore_ascii_case(scheme))
    });
    if !opens {
        return Err(refused(format!(
            "only http, https and mailto addresses open, not `{address}`"
        )));
    }
    let status = run(&mut opener(OsStr::new(address)))
        .map_err(|error| refused(format!("the system could not open `{address}`: {error}")))?;
    if status.success() {
        Ok(())
    } else {
        Err(refused(format!(
            "the system could not open `{address}`: the opener ended with {status}"
        )))
    }
}

#[cfg(test)]
mod tests {
    use wb_model::Error;

    use super::{open, with_the_system};

    #[test]
    fn only_web_and_mail_addresses_reach_the_system() {
        for address in [
            "file:///etc/hosts",
            "javascript:alert(1)",
            "garden/seeds",
            "-a Calculator",
            "",
        ] {
            match open(address, &with_the_system) {
                Err(Error::BadCall { call, message }) => {
                    assert_eq!(call, "openLink");
                    assert!(
                        message.starts_with("only http, https and mailto"),
                        "{message}"
                    );
                }
                other => panic!("{address} answered {other:?}"),
            }
        }
    }
}
