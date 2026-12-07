use serde_json::Value;
use wb_model::{BoardConfig, CONFIG_FILE, Error, Request, SectionId, apply_config_edit};

use super::Board;
use crate::config;
use crate::failure::malformed;
use crate::history::Moment;
use crate::ids::new_request_id;
use crate::lock::LockKey;

const EDITED_BY: &str = "updateConfig";

impl Board {
    pub fn stored_config(&self) -> Result<Option<Value>, Error> {
        let path = self.folder.join(CONFIG_FILE);
        if !path.exists() {
            return Ok(None);
        }
        serde_json::to_value(self.config()?)
            .map(Some)
            .map_err(malformed(&path))
    }

    pub fn update_config(&self, edit: &Value) -> Result<Value, Error> {
        let path = self.folder.join(CONFIG_FILE);
        let unwritten = serde_json::to_value(BoardConfig::default()).map_err(malformed(&path))?;
        if !path.exists() && apply_config_edit(&unwritten, edit) == unwritten {
            return Ok(unwritten);
        }
        let held = self.lock(&LockKey::Config, "the board's config")?;
        let edited = config::change(&held, |config| {
            let before = serde_json::to_value(&*config).map_err(malformed(&path))?;
            let edit = under_current_names(edit, config);
            *config =
                serde_json::from_value(apply_config_edit(&before, &edit)).map_err(|error| {
                    Error::BadCall {
                        call: EDITED_BY.to_owned(),
                        message: format!("the config after this edit does not fit: {error}"),
                    }
                })?;
            serde_json::to_value(&*config).map_err(malformed(&path))
        })?;
        drop(held);
        self.finish_retags_unless_busy()?;
        Ok(edited)
    }

    pub fn ask_tidy(
        &self,
        target: Option<&SectionId>,
        layout: Option<&Value>,
    ) -> Result<Request, Error> {
        let path = self.folder.join(CONFIG_FILE);
        let held = self.lock(&LockKey::Config, "the board's config")?;
        config::change(&held, |config| {
            let taken = config.request_ids();
            let id = new_request_id(|id| taken.contains(&id));
            let request =
                Request::tidy(id, target.cloned(), layout.cloned(), Moment::now().millis());
            config.ask(&request).map_err(malformed(&path))?;
            Ok(request)
        })
    }
}

fn under_current_names(edit: &Value, config: &BoardConfig) -> Value {
    let mut edit = edit.clone();
    if let Some(tags) = edit.get_mut("tags").and_then(Value::as_array_mut) {
        tags.retain_mut(|entry| follows_renames(entry.get_mut("name"), config));
    }
    if let Some(removed) = edit.get_mut("removedTags").and_then(Value::as_array_mut) {
        removed.retain_mut(|name| follows_renames(Some(name), config));
    }
    edit
}

fn follows_renames(name: Option<&mut Value>, config: &BoardConfig) -> bool {
    let Some(name) = name else {
        return true;
    };
    let pending = config
        .retags
        .iter()
        .find(|pending| Some(pending.from.as_str()) == name.as_str());
    match pending.map(|pending| &pending.to) {
        None => true,
        Some(Some(to)) => {
            *name = Value::String(to.to_string());
            true
        }
        Some(None) => false,
    }
}
