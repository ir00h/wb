mod common;

use common::{Scratch, run};

const HELP: &str = "-h";
const COMMANDS_HEADING: &str = "Commands:";
const HELP_COMMAND: &str = "help";
const ENTRY_INDENT: usize = 2;
const LONG_OPTION_INDENT: usize = 6;

const EVERY_COMMAND: &[&str] = &[
    "wb --board --help --json --version --workspace",
    "wb board --board --help --json --version --workspace",
    "wb board list --board --help --json --version --workspace",
    "wb board show [ID] --board --help --json --version --workspace",
    "wb board add <NAME> --board --help --json --parent --section --version --workspace",
    "wb board dup [ID] --board --help --json --version --workspace",
    "wb board rm <ID> --board --help --json --version --workspace",
    "wb board rename <NAME> --board --help --json --version --workspace",
    "wb board set --align --arrange --board --card-columns --card-order --columns --height --help --hue --json --max-height --max-width --min-height --min-width --name --order --version --view --width --workspace",
    "wb board tidy --board --help --json --version --workspace",
    "wb board link --board --help --json --version --workspace",
    "wb board unlink --board --help --json --version --workspace",
    "wb board init --board --force --help --json --name --no-link --template --version --workspace",
    "wb section --board --help --json --version --workspace",
    "wb section list --board --help --json --version --workspace",
    "wb section add <NAME> --board --help --hue --json --note --parent --version --workspace",
    "wb section rename <SECTION> <NAME> --board --help --json --version --workspace",
    "wb section move <SECTION> --board --help --json --parent --version --workspace",
    "wb section rm <SECTION> --board --help --json --move-to --recursive --version --workspace",
    "wb section set <SECTION> --align --arrange --board --card-columns --card-order --columns --height --help --json --max-height --max-width --min-height --min-width --next --no-next --order --version --view --width --workspace",
    "wb section tidy <SECTION> --align --arrange --board --card-columns --card-order --columns --height --help --json --max-height --max-width --min-height --min-width --order --version --view --width --workspace",
    "wb section set-default <SECTION> --board --help --json --version --workspace",
    "wb section set-archive <SECTION> --board --help --json --version --workspace",
    "wb note --board --help --json --version --workspace",
    "wb note list --board --deleted --exact --help --here --json --rules --section --stack --tag --version --workspace",
    "wb note show <ID> --board --help --json --version --workspace",
    "wb note history <ID> --board --help --json --version --workspace",
    "wb note head <ID> <VERSION> --board --help --json --version --workspace",
    "wb note merge <ID> <A> <B> --board --body --draft --file --help --json --version --workspace",
    "wb note stack <IDS>... --board --bottom --create --help --json --name --order --section --top --version --workspace",
    "wb note unstack [IDS]... --board --help --json --name --section --version --workspace",
    "wb note add --allow-broken-links --board --body --create --file --help --json --new-tag --order --section --source --stack --tag --title --version --workspace",
    "wb note set <ID> --add-tag --board --help --json --key --new-tag --rm-tag --source --version --workspace",
    "wb note mv <ID> --board --create --help --json --section --to-board --version --workspace",
    "wb note copy <ID> --board --create --help --json --section --to-board --version --workspace",
    "wb note next <ID> --board --help --json --version --workspace",
    "wb note rm <ID> --board --force --help --json --version --workspace",
    "wb note restore <ID> --board --help --json --version --workspace",
    "wb note edit <ID> --allow-broken-links --append --board --body --file --help --json --title --version --workspace",
    "wb tag --board --help --json --version --workspace",
    "wb tag list --board --help --json --version --workspace",
    "wb tag add <NAME> --board --help --hue --json --new-tag --version --workspace",
    "wb tag rm <NAME> --board --from-notes --help --json --version --workspace",
    "wb tag rename <OLD> <NEW> --board --help --json --new-tag --version --workspace",
    "wb template --board --help --json --version --workspace",
    "wb template list --board --help --json --version --workspace",
    "wb template show <NAME> --board --help --json --version --workspace",
    "wb rules --board --help --json --version --workspace",
    "wb rules set --allow-broken-links --board --body --file --help --json --title --version --workspace",
    "wb rules edit --allow-broken-links --append --board --body --file --help --json --title --version --workspace",
    "wb rules init --board --force --help --json --version --workspace",
    "wb context --all --all-questions --archived --board --full --help --here --json --quiet-if-unlinked --rules --tag --version --workspace",
    "wb archive --board --dry-run --help --here --json --merged --section --tag --version --workspace",
    "wb attach <NOTE> <PATH>... --board --embed --force --help --json --version --workspace",
    "wb links <NOTE> --board --help --json --version --workspace",
    "wb backlinks <NOTE> --all-boards --board --help --json --version --workspace",
    "wb search <TEXT> --board --deleted --exact --help --here --json --rules --section --stack --tag --version --workspace",
    "wb doctor --all-boards --board --help --json --version --workspace",
];

fn short_help(scratch: &Scratch, path: &[String]) -> String {
    let mut wb = scratch.command();
    wb.arg("--workspace")
        .arg(scratch.workspace())
        .args(path)
        .arg(HELP);
    run(wb, None).ok().stdout
}

fn entry(line: &str) -> Option<&str> {
    let text = line.trim_start();
    let indent = line.len() - text.len();
    let is_entry =
        indent == ENTRY_INDENT || (indent == LONG_OPTION_INDENT && text.starts_with("--"));
    if !is_entry {
        return None;
    }
    let text = text.trim_start_matches("-h, ").trim_start_matches("-V, ");
    text.split_whitespace().next()
}

fn described(page: &str) -> (Vec<String>, Vec<String>, Vec<String>) {
    let (mut commands, mut arguments, mut options) = (Vec::new(), Vec::new(), Vec::new());
    let mut heading = "";
    for line in page.lines() {
        if !line.starts_with(' ') && line.ends_with(':') {
            heading = line;
            continue;
        }
        let Some(first) = entry(line) else {
            continue;
        };
        if let Some(option) = first.strip_prefix("--") {
            options.push(format!("--{option}"));
        } else if first.starts_with(['<', '[']) {
            arguments.push(first.to_owned());
        } else if heading == COMMANDS_HEADING && first != HELP_COMMAND {
            commands.push(first.to_owned());
        }
    }
    options.sort();
    (commands, arguments, options)
}

fn walk(scratch: &Scratch, path: &[String], listed: &mut Vec<String>) {
    let (commands, arguments, options) = described(&short_help(scratch, path));
    let mut line = vec!["wb".to_owned()];
    line.extend(path.iter().cloned());
    line.extend(arguments);
    line.extend(options);
    listed.push(line.join(" "));
    for command in commands {
        let mut deeper = path.to_vec();
        deeper.push(command);
        walk(scratch, &deeper, listed);
    }
}

#[test]
fn wb_has_these_commands_arguments_and_options() {
    let scratch = Scratch::new("commands");
    let mut listed = Vec::new();
    walk(&scratch, &[], &mut listed);
    assert_eq!(
        listed,
        EVERY_COMMAND,
        "wb's commands and options changed; the list is:\n    \"{}\",",
        listed.join("\",\n    \"")
    );
}
