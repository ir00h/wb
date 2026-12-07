use alloc::string::String;
use alloc::vec::Vec;

use serde::{Deserialize, Serialize};
use serde_json::Value;

use crate::config::BoardConfig;
use crate::id::SectionId;

pub const REQUEST_TTL_MS: u64 = 24 * 60 * 60 * 1000;
pub const TIDY: &str = "tidy";

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
#[cfg_attr(feature = "ts", derive(ts_rs::TS))]
pub struct Request {
    pub id: String,
    pub kind: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[cfg_attr(feature = "ts", ts(optional))]
    pub target: Option<SectionId>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[cfg_attr(feature = "ts", ts(optional, type = "unknown"))]
    pub layout: Option<Value>,
    #[cfg_attr(feature = "ts", ts(type = "number"))]
    pub at: u64,
}

impl Request {
    #[must_use]
    pub fn tidy(id: String, target: Option<SectionId>, layout: Option<Value>, at: u64) -> Request {
        Request {
            id,
            kind: TIDY.into(),
            target,
            layout,
            at,
        }
    }
}

fn waited_too_long(request: &Value, now: u64) -> bool {
    let asked = request
        .get("at")
        .and_then(Value::as_u64)
        .unwrap_or_default();
    now.saturating_sub(asked) > REQUEST_TTL_MS
}

impl BoardConfig {
    #[must_use]
    pub fn request_ids(&self) -> Vec<&str> {
        self.requests
            .iter()
            .flatten()
            .filter_map(|request| request.get("id")?.as_str())
            .collect()
    }

    pub fn ask(&mut self, request: &Request) -> Result<(), serde_json::Error> {
        let asked = serde_json::to_value(request)?;
        let requests = self.requests.get_or_insert_with(Vec::new);
        requests.retain(|waiting| !waited_too_long(waiting, request.at));
        requests.push(asked);
        Ok(())
    }
}
