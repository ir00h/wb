mod common;

use std::path::{Path, PathBuf};

use common::{Garden, git, wb_at};

const REPOSITORY: &str = "repo";

fn on_branch(garden: &Garden, branch: &str) -> PathBuf {
    let scratch = &garden.scratch;
    git(
        scratch,
        &["init", "--quiet", "--initial-branch=main", REPOSITORY],
    );
    git(
        scratch,
        &[
            "-C",
            REPOSITORY,
            "commit",
            "--quiet",
            "--allow-empty",
            "--message=start",
        ],
    );
    git(
        scratch,
        &["-C", REPOSITORY, "switch", "--quiet", "-c", branch],
    );
    scratch.path().join(REPOSITORY)
}

fn ids_at(garden: &Garden, folder: &Path, args: &[&str]) -> Vec<String> {
    let mut all = vec!["--board", "garden", "--json"];
    all.extend_from_slice(args);
    wb_at(&garden.scratch, folder, &all)
        .ok()
        .json()
        .as_array()
        .expect("a list")
        .iter()
        .map(|note| note["id"].as_str().expect("an id").to_owned())
        .collect()
}

#[test]
fn here_picks_the_notes_tagged_with_the_current_branch_in_list_and_search() {
    let garden = Garden::new("filters-here");
    let mine = garden.add_note(&["--title", "Bean rows", "--tag", "branch/bean-rows"]);
    let both = garden.add_note(&[
        "--title",
        "Bean poles",
        "--tag",
        "branch/bean-rows",
        "--tag",
        "plan",
    ]);
    garden.add_note(&["--title", "Bean soup", "--tag", "branch/soup"]);
    let repository = on_branch(&garden, "Bean-Rows");
    assert_eq!(
        ids_at(&garden, &repository, &["note", "list", "--here"]),
        [both.clone(), mine.clone()]
    );
    assert_eq!(
        ids_at(
            &garden,
            &repository,
            &["note", "list", "--here", "--tag", "plan"]
        ),
        std::slice::from_ref(&both)
    );
    assert_eq!(
        ids_at(&garden, &repository, &["search", "bean", "--here"]),
        [both, mine]
    );
}

#[test]
fn here_is_refused_outside_a_repository_and_on_a_detached_head() {
    let garden = Garden::new("filters-here-refused");
    let outside = garden.wb(&["note", "list", "--here"]);
    assert_eq!(
        (garden.scratch.normalise(&outside.stderr, &[]), outside.code),
        (
            "--here needs a git repository, and <tmp> is not inside one.\n".to_owned(),
            1
        )
    );
    let repository = on_branch(&garden, "bean-rows");
    git(
        &garden.scratch,
        &["-C", REPOSITORY, "checkout", "--quiet", "--detach"],
    );
    let detached = wb_at(
        &garden.scratch,
        &repository,
        &["--board", "garden", "search", "bean", "--here"],
    );
    assert_eq!(
        (detached.stderr.as_str(), detached.code),
        (
            "--here needs a branch, and the repository is on a detached HEAD.\n",
            1
        )
    );
}

#[test]
fn stack_picks_the_notes_of_a_stack_by_its_name_without_regard_to_case() {
    let garden = Garden::new("filters-stack");
    let top = garden.add_note(&[
        "--title",
        "Pile top",
        "--section",
        "Beds",
        "--stack",
        "Pile",
        "--order",
        "1",
    ]);
    let under = garden.add_note(&[
        "--title",
        "Pile under",
        "--section",
        "Beds",
        "--stack",
        "Pile",
        "--order",
        "2",
    ]);
    garden.add_note(&["--title", "Pile apart", "--section", "Beds"]);
    garden.add_note(&[
        "--title",
        "Other pile",
        "--section",
        "Beds",
        "--stack",
        "Other",
    ]);
    let listed = garden.wb(&["note", "list", "--stack", "PILE"]).ok();
    assert_eq!(
        garden.normalise(&listed.stdout, &[("nTOP000", &top), ("nUNDER0", &under)]),
        "ID       TITLE       SECTION  STACK  TAGS\nnTOP000  Pile top    Beds     Pile   -\nnUNDER0  Pile under  Beds     Pile   -\n"
    );
    let found = garden
        .wb(&["search", "pile", "--stack", "pile", "--json"])
        .ok()
        .json();
    let found: Vec<&str> = found
        .as_array()
        .expect("a list")
        .iter()
        .map(|hit| hit["id"].as_str().expect("an id"))
        .collect();
    assert_eq!(found, [top.as_str(), under.as_str()]);
}
