use std::fs;
use std::path::{Path, PathBuf};

use wb_model::{BUILT_IN_TEMPLATES, Error, is_template_name};

use crate::failure::io_failure;

const TEMPLATES_FOLDER: &str = ".templates";
const TEMPLATE_EXTENSION: &str = ".json";

#[derive(Debug, Clone, PartialEq)]
pub struct TemplateFile {
    pub name: String,
    pub path: Option<PathBuf>,
    pub overrides: bool,
    pub text: String,
}

fn own_template(root: &Path, name: &str) -> PathBuf {
    root.join(TEMPLATES_FOLDER)
        .join(format!("{name}{TEMPLATE_EXTENSION}"))
}

fn written(text: String) -> Option<String> {
    Some(text).filter(|text| !text.trim().is_empty())
}

fn built_in(name: &str) -> Option<TemplateFile> {
    BUILT_IN_TEMPLATES
        .iter()
        .find(|(built_in, _)| *built_in == name)
        .map(|(name, text)| TemplateFile {
            name: (*name).to_owned(),
            path: None,
            overrides: false,
            text: (*text).to_owned(),
        })
}

pub fn template_file(root: &Path, name: &str) -> Result<Option<TemplateFile>, Error> {
    let path = own_template(root, name);
    if path.is_file() {
        let text = fs::read_to_string(&path).map_err(io_failure(&path))?;
        if let Some(text) = written(text) {
            return Ok(Some(TemplateFile {
                name: name.to_owned(),
                overrides: built_in(name).is_some(),
                path: Some(path),
                text,
            }));
        }
    }
    Ok(built_in(name))
}

pub fn template_files(root: &Path) -> Vec<TemplateFile> {
    let mut files: Vec<TemplateFile> = BUILT_IN_TEMPLATES
        .iter()
        .filter_map(|(name, _)| built_in(name))
        .collect();
    let own: Vec<String> = fs::read_dir(root.join(TEMPLATES_FOLDER))
        .into_iter()
        .flatten()
        .filter_map(Result::ok)
        .filter_map(|entry| {
            let name = entry.file_name().into_string().ok()?;
            Some(name.strip_suffix(TEMPLATE_EXTENSION)?.to_owned())
        })
        .filter(|name| is_template_name(name))
        .collect();
    for name in own {
        let path = own_template(root, &name);
        if !path.is_file() {
            continue;
        }
        let Some(text) = written(fs::read_to_string(&path).unwrap_or_default()) else {
            continue;
        };
        let overrides = files.iter().any(|file| file.name == name);
        files.retain(|file| file.name != name);
        files.push(TemplateFile {
            name,
            path: Some(path),
            overrides,
            text,
        });
    }
    files.sort_by(|one, other| one.name.cmp(&other.name));
    files
}
