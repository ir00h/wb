mod common;

use std::fs;

use common::{Garden, Run};
use serde_json::json;

struct Attaching {
    garden: Garden,
    plant: String,
}

impl Attaching {
    fn new(name: &str) -> Attaching {
        let garden = Garden::new(name);
        let plant = garden.add_note(&[
            "--title",
            "Plant list",
            "--section",
            "none",
            "--body",
            "Beans.",
        ]);
        let attaching = Attaching { garden, plant };
        attaching.write("src/report.html", "<p>report</p>\n");
        attaching.write("src/other/report.html", "<p>other</p>\n");
        attaching.write("src/proto/index.html", "index\n");
        attaching.write("src/proto/css/site.css", "body{}\n");
        attaching.write("src/my report (v2) [draft].txt", "one\n");
        attaching.write("src/shot.png", "fake png\n");
        std::os::unix::fs::symlink(
            "../report.html",
            attaching.outside("src/proto/link-to-report"),
        )
        .expect("a link");
        std::os::unix::fs::symlink("/etc", attaching.outside("src/proto/css/etc")).expect("a link");
        attaching
    }

    fn outside(&self, relative: &str) -> std::path::PathBuf {
        self.garden.scratch.path().join(relative)
    }

    fn write(&self, relative: &str, text: &str) {
        let path = self.outside(relative);
        fs::create_dir_all(path.parent().expect("a folder")).expect("folder");
        fs::write(path, text).expect("written");
    }

    fn wb(&self, args: &[&str]) -> Run {
        self.garden.wb(args)
    }

    fn answer(&self, run: &Run) -> String {
        let text = format!("{}{}exit {}", run.stdout, run.stderr, run.code);
        self.garden
            .normalise(&text, &[("PLANT", self.plant.as_str())])
    }

    fn note(&self) -> String {
        let text = fs::read_to_string(
            self.garden
                .scratch
                .workspace()
                .join(format!("garden/plant-list-{}.md", self.plant)),
        )
        .expect("the note file");
        self.garden
            .normalise(&text, &[("PLANT", self.plant.as_str())])
    }
}

#[test]
fn files_and_folders_are_copied_and_linked_as_recorded() {
    let attaching = Attaching::new("attach-recorded");
    let plant = attaching.plant.clone();
    let run = attaching.wb(&["attach", &plant, "src/report.html"]);
    assert_eq!(
        attaching.answer(&run),
        "Attached to PLANT:\n  files/PLANT/report.html\nexit 0"
    );
    let run = attaching.wb(&["attach", &plant, "src/proto"]);
    assert_eq!(
        attaching.answer(&run),
        "Attached to PLANT:\n  files/PLANT/proto/\nLeft out, because they are links: proto/css/etc, proto/link-to-report\nexit 0"
    );
    let run = attaching.wb(&["attach", &plant, "src/my report (v2) [draft].txt"]);
    assert_eq!(
        attaching.answer(&run),
        "Attached to PLANT:\n  files/PLANT/my%20report%20%28v2%29%20%5Bdraft%5D.txt\nexit 0"
    );
    let run = attaching.wb(&["attach", &plant, "src/shot.png", "--embed", "--json"]);
    assert_eq!(
        attaching
            .garden
            .normalise(&run.ok().stdout, &[("PLANT", plant.as_str())]),
        serde_json::to_string_pretty(&json!({
            "id": "PLANT",
            "board": "garden",
            "note": "<tmp>/ws/garden/plant-list-PLANT.md",
            "files": [{
                "name": "shot.png",
                "link": "files/PLANT/shot.png",
                "path": "<tmp>/ws/garden/files/PLANT/shot.png",
                "folder": false,
                "replaced": false,
                "picture": "assets/b422de0f470068c3.png"
            }],
            "skipped": []
        }))
        .expect("JSON")
            + "\n"
    );
    assert_eq!(
        attaching.note(),
        "---\nid: PLANT\n---\n\n# Plant list\n\nBeans.\n\n## Attachments\n\n\
         - [report.html](files/PLANT/report.html)\n\
         - [proto](files/PLANT/proto)\n\
         - [my report (v2) draft.txt](files/PLANT/my%20report%20%28v2%29%20%5Bdraft%5D.txt)\n\
         - [shot.png](files/PLANT/shot.png)\n  ![shot.png](assets/b422de0f470068c3.png)\n"
    );
}

#[test]
fn a_name_attached_already_is_refused_until_it_is_replaced() {
    let attaching = Attaching::new("attach-same-name");
    let plant = attaching.plant.clone();
    attaching.wb(&["attach", &plant, "src/report.html"]).ok();
    let run = attaching.wb(&["attach", &plant, "src/other/report.html", "--json"]);
    assert_eq!(
        attaching.answer(&run),
        "The note has an attachment called report.html already (files/PLANT/report.html); pass --force to replace it.\nexit 1"
    );
    let run = attaching.wb(&["attach", &plant, "src/other/report.html", "--force"]);
    assert_eq!(
        attaching.answer(&run),
        "Attached to PLANT:\n  files/PLANT/report.html  (replaced)\nexit 0"
    );
    assert_eq!(
        attaching
            .note()
            .matches("](files/PLANT/report.html)")
            .count(),
        1
    );
}

#[test]
fn paths_that_cannot_be_attached_are_refused_before_anything_is_copied() {
    let attaching = Attaching::new("attach-refused");
    let plant = attaching.plant.clone();
    let board = attaching.garden.scratch.workspace().join("garden");
    let board = board.to_str().expect("a path");
    for (args, said) in [
        (
            vec!["src/report.html", "src/nothing.pdf"],
            "There is nothing at <tmp>/src/nothing.pdf.",
        ),
        (
            vec!["src/report.html", "src/other/report.html"],
            "Two of the paths are called report.html; attach them to the note one at a time, or rename one.",
        ),
        (
            vec![board],
            "<tmp>/ws/garden holds the board itself and cannot be attached to it.",
        ),
        (vec!["/"], "/ has no usable name."),
    ] {
        let mut all = vec!["attach", plant.as_str()];
        all.extend(args);
        let run = attaching.wb(&all);
        assert_eq!(attaching.answer(&run), format!("{said}\nexit 1"));
    }
    let run = attaching.wb(&["attach", "nzzzzzz", "src/report.html"]);
    assert_eq!(
        attaching.answer(&run),
        "There is no note nzzzzzz on board garden; `wb note list` shows the notes there are.\nexit 1"
    );
    assert!(
        !attaching
            .garden
            .scratch
            .workspace()
            .join("garden/files")
            .exists()
    );
    assert!(attaching.note().ends_with("Beans.\n"));
}

#[test]
fn a_note_takes_its_attachments_to_the_trash_and_back() {
    let attaching = Attaching::new("attach-trash");
    let plant = attaching.plant.clone();
    attaching
        .wb(&["attach", &plant, "src/report.html", "src/proto"])
        .ok();
    let run = attaching.wb(&["note", "rm", &plant, "--json"]);
    assert_eq!(
        run.ok().json()["attachments"],
        json!(format!(
            "{}/ws/garden/.trash/files/{plant}",
            attaching.garden.scratch.path().display()
        ))
    );
    let run = attaching.wb(&["attach", &plant, "src/shot.png"]);
    assert_eq!(
        attaching.answer(&run),
        "There is no note PLANT on board garden; it is in the trash, and `wb note restore PLANT` brings it back.\nexit 1"
    );
    let run = attaching.wb(&["note", "restore", &plant, "--json"]);
    assert_eq!(run.ok().json()["attachments"], json!(true));
    let files = attaching
        .garden
        .scratch
        .workspace()
        .join("garden/files")
        .join(&plant);
    assert_eq!(
        fs::read_to_string(files.join("proto/css/site.css")).expect("back"),
        "body{}\n"
    );
    assert!(files.join("report.html").is_file());
}

#[test]
fn a_note_shows_what_is_attached_to_it() {
    let attaching = Attaching::new("attach-show");
    let plant = attaching.plant.clone();
    attaching
        .wb(&["attach", &plant, "src/report.html", "src/proto"])
        .ok();
    let run = attaching.wb(&["note", "show", &plant]);
    assert!(
        attaching.answer(&run).contains(
            "\nAttachments:\n  proto/  <tmp>/ws/garden/files/PLANT/proto\n  report.html  <tmp>/ws/garden/files/PLANT/report.html\n\nBacklinks: none\n"
        ),
        "{}",
        run.stdout
    );
    let run = attaching.wb(&["note", "show", &plant, "--json"]);
    assert_eq!(
        run.ok().json()["attachments"][0],
        json!({
            "name": "proto",
            "link": format!("files/{plant}/proto"),
            "path": format!("{}/ws/garden/files/{plant}/proto", attaching.garden.scratch.path().display()),
            "folder": true
        })
    );
}

#[test]
fn a_note_shows_its_links_then_its_attachments_then_its_backlinks() {
    let attaching = Attaching::new("attach-show-links");
    let plant = attaching.plant.clone();
    let bed = attaching.garden.add_note(&[
        "--title",
        "Bed map",
        "--section",
        "none",
        "--body",
        &format!("See [[{plant}]]."),
    ]);
    attaching
        .wb(&[
            "note",
            "edit",
            &plant,
            "--body",
            &format!("Beans, see [[{bed}]]."),
        ])
        .ok();
    attaching.wb(&["attach", &plant, "src/report.html"]).ok();
    let run = attaching.wb(&["note", "show", &plant]);
    let shown = attaching.answer(&run).replace(&bed, "BED");
    assert!(
        shown.contains(
            "\nLinks:\n  BED  Bed map\n\nAttachments:\n  report.html  <tmp>/ws/garden/files/PLANT/report.html\n\nBacklinks:\n  BED  Bed map\n"
        ),
        "{shown}"
    );
}
