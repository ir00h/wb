use serde_json::{Value, json};
use wb_model::{
    ApplyOp, BoardId, BoardSnapshot, Boards, CALLS, CallFailure, CloseAnswer, CreateBoard, Error,
    FileOpening, Handler, ListedBoard, NoteCard, NoteId, NoteOfBoard, NoteTitles, OneBoard,
    OpenBoard, OpenBoardFile, OpenLink, Outcome, RenameBoard, SaveBoard, StarterRules,
    UpdateConfig, dispatch,
};

const EVERY_CALL: [&str; 18] = [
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
    "openBoardFile",
    "starterRules",
];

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
