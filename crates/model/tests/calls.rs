use serde_json::{Value, json};
use wb_model::{
    ApplyOp, Backlink, Base64Bytes, BoardId, BoardSnapshot, Boards, CALLS, CallFailure,
    CloseAnswer, CopiedNote, CopyNotes, CreateBoard, Error, FileOpening, Handler, ListedBoard,
    MergeDraft, MergeVersions, NoteCard, NoteContent, NoteId, NoteOfBoard, NoteTitles, OneBoard,
    OpenBoard, OpenBoardFile, OpenLink, Outcome, Picture, ReadImage, RenameBoard, SaveBoard,
    SaveImage, SearchNotes, ShownHistory, StarterRules, TwoVersions, UpdateConfig, VersionOfNote,
    WorkspaceHit, dispatch,
};

const EVERY_CALL: [&str; 32] = [
    "listBoards",
    "openBoard",
    "apply",
    "answerClose",
    "loadBoard",
    "saveBoard",
    "loadConfig",
    "updateConfig",
    "workspacePath",
    "createBoard",
    "deleteBoard",
    "duplicateBoard",
    "renameBoard",
    "noteTitles",
    "noteFile",
    "openLink",
    "noteHistory",
    "noteVersion",
    "sealNote",
    "moveHead",
    "mergeDraft",
    "mergeVersions",
    "backlinks",
    "searchNotes",
    "saveImage",
    "readImage",
    "openBoardFile",
    "starterRules",
    "copyNotes",
    "foreignWorkspace",
    "chooseWorkspace",
    "namedBoard",
];

fn content(body: &str) -> NoteContent {
    NoteContent {
        title: "Plant list".to_owned(),
        body: body.to_owned(),
        ..NoteContent::default()
    }
}

struct Garden;

impl Handler for Garden {
    fn list_boards(&self, (): ()) -> Result<Boards, Error> {
        Ok(Boards {
            boards: vec![ListedBoard {
                id: BoardId::parse("garden").expect("board id"),
                name: "Garden".to_owned(),
                cards: 3,
                hue: None,
            }],
        })
    }

    fn open_board(&self, args: OpenBoard) -> Result<BoardSnapshot, Error> {
        Err(match args.board {
            Some(board) => Error::BoardNotFound { board },
            None => Error::NoBoardToOpen,
        })
    }

    fn apply(&self, args: ApplyOp) -> Result<Outcome, Error> {
        Ok(Outcome::Applied {
            note: NoteCard {
                id: NoteId::parse("n1").expect("note id"),
                title: args.board.to_string(),
                body: String::new(),
                tags: Vec::new(),
                section: None,
                stack: None,
                order: None,
            },
        })
    }

    fn answer_close(&self, answer: CloseAnswer) -> Result<(), Error> {
        match answer {
            CloseAnswer::Leave => Ok(()),
            CloseAnswer::Stay => Err(Error::NoBoardToOpen),
        }
    }

    fn load_board(&self, args: OneBoard) -> Result<Value, Error> {
        Ok(json!({ "name": args.board.to_string(), "cards": {}, "sections": {} }))
    }

    fn save_board(&self, args: SaveBoard) -> Result<(), Error> {
        match args.content.get("name") {
            Some(_) => Ok(()),
            None => Err(Error::BoardNotFound { board: args.board }),
        }
    }

    fn load_config(&self, _: OneBoard) -> Result<Option<Value>, Error> {
        Ok(None)
    }

    fn update_config(&self, args: UpdateConfig) -> Result<Value, Error> {
        Ok(json!({ "version": 1, "hue": args.edit["hue"] }))
    }

    fn workspace_path(&self, (): ()) -> Result<String, Error> {
        Ok("/garden-shed".to_owned())
    }

    fn create_board(&self, args: CreateBoard) -> Result<BoardId, Error> {
        let parent = args
            .parent
            .map(|parent| format!("{parent}/"))
            .unwrap_or_default();
        Ok(BoardId::parse(&format!("{parent}{}", args.name.to_lowercase())).expect("board id"))
    }

    fn delete_board(&self, _: OneBoard) -> Result<(), Error> {
        Ok(())
    }

    fn duplicate_board(&self, args: OneBoard) -> Result<BoardId, Error> {
        Ok(BoardId::parse(&format!("{}-copy", args.board)).expect("board id"))
    }

    fn rename_board(&self, args: RenameBoard) -> Result<(), Error> {
        if args.name.is_empty() {
            Err(Error::BoardNotFound { board: args.board })
        } else {
            Ok(())
        }
    }

    fn note_titles(&self, _: OneBoard) -> Result<NoteTitles, Error> {
        Ok(NoteTitles(
            [(
                NoteId::parse("n1").expect("note id"),
                "Plant list".to_owned(),
            )]
            .into(),
        ))
    }

    fn note_file(&self, args: NoteOfBoard) -> Result<Option<String>, Error> {
        Ok((args.note.as_str() == "n1")
            .then(|| format!("/garden-shed/{}/plant-list-n1.md", args.board)))
    }

    fn open_link(&self, args: OpenLink) -> Result<(), Error> {
        if args.address.starts_with("https:") {
            Ok(())
        } else {
            Err(Error::NoBoardToOpen)
        }
    }

    fn note_history(&self, _: NoteOfBoard) -> Result<ShownHistory, Error> {
        Ok(ShownHistory {
            head: Some("v1".to_owned()),
            created: Some(1.0),
            versions: Vec::new(),
        })
    }

    fn note_version(&self, args: VersionOfNote) -> Result<NoteContent, Error> {
        Ok(content(&args.v))
    }

    fn seal_note(&self, args: NoteOfBoard) -> Result<bool, Error> {
        Ok(args.note.as_str() == "n1")
    }

    fn move_head(&self, args: VersionOfNote) -> Result<NoteContent, Error> {
        Ok(content(&format!("head {}", args.v)))
    }

    fn merge_draft(&self, args: TwoVersions) -> Result<MergeDraft, Error> {
        Ok(MergeDraft {
            a: args.a,
            b: args.b,
            base: None,
            ours: String::new(),
            theirs: String::new(),
            text: String::new(),
            conflicts: 0,
        })
    }

    fn merge_versions(&self, args: MergeVersions) -> Result<NoteContent, Error> {
        Ok(content(&args.text))
    }

    fn backlinks(&self, args: NoteOfBoard) -> Result<Vec<Backlink>, Error> {
        Ok(vec![Backlink {
            board: "kitchen".to_owned(),
            id: "n2".to_owned(),
            title: "Soup".to_owned(),
            section: None,
            label: Some(args.note.to_string()),
        }])
    }

    fn search_notes(&self, args: SearchNotes) -> Result<Vec<WorkspaceHit>, Error> {
        Ok(vec![
            WorkspaceHit {
                board: "kitchen".to_owned(),
                board_name: "Kitchen".to_owned(),
                id: "n2".to_owned(),
                title: "Soup".to_owned(),
                section: None,
                tags: Vec::new(),
                excerpt: args.text,
            };
            usize::try_from(args.limit).expect("a count")
        ])
    }

    fn save_image(&self, args: SaveImage) -> Result<String, Error> {
        Ok(format!("assets/{}.{}", args.bytes.0.len(), args.extension))
    }

    fn read_image(&self, args: ReadImage) -> Result<Picture, Error> {
        Ok(Picture {
            media_type: "image/png".to_owned(),
            bytes: Base64Bytes(args.name.into_bytes()),
        })
    }

    fn open_board_file(&self, args: OpenBoardFile) -> Result<FileOpening, Error> {
        Ok(if args.path.contains("setup") {
            FileOpening::Revealed
        } else {
            FileOpening::Opened
        })
    }

    fn starter_rules(&self, args: OneBoard) -> Result<StarterRules, Error> {
        Ok(StarterRules {
            title: "Rules for this board".to_owned(),
            body: args.board.to_string(),
        })
    }

    fn copy_notes(&self, args: CopyNotes) -> Result<Vec<CopiedNote>, Error> {
        Ok(args
            .copies
            .into_iter()
            .map(|copy| CopiedNote {
                of: copy.of,
                id: copy.id,
                note: content(args.to.as_str()),
            })
            .collect())
    }
    fn foreign_workspace(&self, (): ()) -> Result<Option<String>, Error> {
        Ok(Some("/srv/boards".to_owned()))
    }

    fn choose_workspace(&self, (): ()) -> Result<Option<String>, Error> {
        Ok(None)
    }

    fn named_board(&self, (): ()) -> Result<Option<BoardId>, Error> {
        Ok(Some(BoardId::parse("kitchen").expect("board id")))
    }
}

fn failure(outcome: Result<Value, CallFailure>) -> Value {
    serde_json::to_value(outcome.expect_err("the call fails")).expect("serialised")
}

#[test]
fn every_call_of_the_table_reaches_its_handler() {
    assert_eq!(CALLS, EVERY_CALL);
    assert_eq!(
        dispatch(&Garden, "listBoards", Value::Null).expect("listed"),
        json!({ "boards": [{ "id": "garden", "name": "Garden", "cards": 3, "hue": null }] })
    );
    let applied = dispatch(
        &Garden,
        "apply",
        json!({ "board": "kitchen", "op": { "type": "editNote", "note": "n1", "edit": { "title": null, "body": { "type": "append", "text": "Basil" } } } }),
    )
    .expect("applied");
    assert_eq!(applied["type"], "applied");
    assert_eq!(applied["note"]["title"], "kitchen");
    assert_eq!(
        dispatch(&Garden, "answerClose", json!({ "type": "leave" })).expect("answered"),
        Value::Null
    );
    assert_eq!(
        failure(dispatch(&Garden, "answerClose", json!({ "type": "stay" })))["error"]["type"],
        "noBoardToOpen"
    );
    assert_eq!(
        dispatch(&Garden, "foreignWorkspace", Value::Null).expect("answered"),
        json!("/srv/boards")
    );
    assert_eq!(
        dispatch(&Garden, "chooseWorkspace", Value::Null).expect("answered"),
        Value::Null
    );
    assert_eq!(
        dispatch(&Garden, "namedBoard", Value::Null).expect("answered"),
        json!("kitchen")
    );
}

#[test]
fn the_board_calls_take_and_answer_the_window_shapes() {
    let answered = |call: &str, args: Value| dispatch(&Garden, call, args).expect(call);
    assert_eq!(
        answered("loadBoard", json!({ "board": "garden" })),
        json!({ "name": "garden", "cards": {}, "sections": {} })
    );
    assert_eq!(
        answered(
            "saveBoard",
            json!({ "board": "garden", "content": { "name": "Garden" } })
        ),
        Value::Null
    );
    assert_eq!(
        answered("loadConfig", json!({ "board": "garden" })),
        Value::Null
    );
    assert_eq!(
        answered(
            "updateConfig",
            json!({ "board": "garden", "edit": { "hue": 120 } })
        ),
        json!({ "version": 1, "hue": 120 })
    );
    assert_eq!(
        answered("workspacePath", Value::Null),
        json!("/garden-shed")
    );
    assert_eq!(
        answered(
            "createBoard",
            json!({ "parent": "garden", "name": "Seeds" })
        ),
        json!("garden/seeds")
    );
    assert_eq!(
        answered("createBoard", json!({ "parent": null, "name": "Kitchen" })),
        json!("kitchen")
    );
    assert_eq!(
        answered("deleteBoard", json!({ "board": "garden" })),
        Value::Null
    );
    assert_eq!(
        answered("duplicateBoard", json!({ "board": "garden" })),
        json!("garden-copy")
    );
    assert_eq!(
        answered(
            "renameBoard",
            json!({ "board": "garden", "name": "Allotment" })
        ),
        Value::Null
    );
    assert_eq!(
        answered("noteTitles", json!({ "board": "garden" })),
        json!({ "n1": "Plant list" })
    );
    assert_eq!(
        answered("noteFile", json!({ "board": "garden", "note": "n1" })),
        json!("/garden-shed/garden/plant-list-n1.md")
    );
    assert_eq!(
        answered("noteFile", json!({ "board": "garden", "note": "n2" })),
        Value::Null
    );
    assert_eq!(
        answered(
            "openLink",
            json!({ "address": "https://example.com/seeds" })
        ),
        Value::Null
    );
}

#[test]
fn the_note_tool_calls_take_and_answer_the_window_shapes() {
    let answered = |call: &str, args: Value| dispatch(&Garden, call, args).expect(call);
    let note = json!({ "board": "garden", "note": "n1" });
    assert_eq!(
        answered("noteHistory", note.clone()),
        json!({ "head": "v1", "created": 1.0, "versions": [] })
    );
    assert_eq!(
        answered(
            "noteVersion",
            json!({ "board": "garden", "note": "n1", "v": "v2" })
        )["body"],
        "v2"
    );
    assert_eq!(answered("sealNote", note.clone()), json!(true));
    assert_eq!(
        answered(
            "moveHead",
            json!({ "board": "garden", "note": "n1", "v": "v1" })
        )["body"],
        "head v1"
    );
    assert_eq!(
        answered(
            "mergeDraft",
            json!({ "board": "garden", "note": "n1", "a": "v2", "b": "v3" })
        ),
        json!({ "a": "v2", "b": "v3", "base": null, "ours": "", "theirs": "", "text": "", "conflicts": 0 })
    );
    assert_eq!(
        answered(
            "mergeVersions",
            json!({ "board": "garden", "note": "n1", "a": "v2", "b": "v3", "text": "both" })
        ),
        json!({ "tags": [], "title": "Plant list", "body": "both", "source": "" })
    );
    assert_eq!(
        answered("backlinks", note.clone()),
        json!([{ "board": "kitchen", "id": "n2", "title": "Soup", "section": null, "label": "n1" }])
    );
    assert_eq!(
        answered(
            "searchNotes",
            json!({ "text": "soup", "except": null, "limit": 2 })
        )
        .as_array()
        .map(Vec::len),
        Some(2)
    );
    assert_eq!(
        answered(
            "saveImage",
            json!({ "board": "garden", "extension": "png", "bytes": "iVBORw==" })
        ),
        json!("assets/4.png")
    );
    assert_eq!(
        answered("readImage", json!({ "board": "garden", "name": "foo" })),
        json!({ "mediaType": "image/png", "bytes": "Zm9v" })
    );
    assert_eq!(
        answered(
            "openBoardFile",
            json!({ "board": "garden", "path": "files/n1/setup.sh" })
        ),
        json!("revealed")
    );
    assert_eq!(
        answered("starterRules", json!({ "board": "garden" })),
        json!({ "title": "Rules for this board", "body": "garden" })
    );
    assert_eq!(
        answered(
            "copyNotes",
            json!({ "board": "garden", "to": "kitchen", "copies": [{ "of": "n1", "id": "n9" }] })
        ),
        json!([{ "of": "n1", "id": "n9", "tags": [], "title": "Plant list", "body": "kitchen", "source": "" }])
    );
}

#[test]
fn bytes_that_are_not_base64_are_refused_before_the_handler() {
    let refused = failure(dispatch(
        &Garden,
        "saveImage",
        json!({ "board": "garden", "extension": "png", "bytes": "iVBOR" }),
    ));
    assert_eq!(refused["error"]["type"], "badCall");
    assert_eq!(refused["error"]["call"], "saveImage");
}

#[test]
fn a_failing_call_crosses_as_the_error_and_its_sentence() {
    assert_eq!(
        failure(dispatch(
            &Garden,
            "openBoard",
            json!({ "board": "kitchen" })
        )),
        json!({
            "error": { "type": "boardNotFound", "board": "kitchen" },
            "message": "there is no board `kitchen` in this workspace"
        })
    );
}

#[test]
fn unknown_calls_and_arguments_that_do_not_fit_are_refused() {
    let unknown = failure(dispatch(&Garden, "deleteEverything", Value::Null));
    assert_eq!(unknown["error"]["type"], "badCall");
    assert_eq!(
        unknown["error"]["message"],
        format!(
            "there is no such call; the calls are {}",
            EVERY_CALL.join(", ")
        )
    );
    let misfit = failure(dispatch(
        &Garden,
        "apply",
        json!({ "board": "Not a board" }),
    ));
    assert_eq!(misfit["error"]["type"], "badCall");
    assert_eq!(misfit["error"]["call"], "apply");
}
