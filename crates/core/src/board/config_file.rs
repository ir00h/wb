use serde_json::Value;
use wb_model::{BoardConfig, CONFIG_FILE, Error, apply_config_edit};

use super::Board;
use crate::config;
use crate::failure::malformed;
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
        config::change(&held, |config| {
            let before = serde_json::to_value(&*config).map_err(malformed(&path))?;
            *config =
                serde_json::from_value(apply_config_edit(&before, edit)).map_err(|error| {
                    Error::BadCall {
                        call: EDITED_BY.to_owned(),
                        message: format!("the config after this edit does not fit: {error}"),
                    }
                })?;
            serde_json::to_value(&*config).map_err(malformed(&path))
        })
    }
}
