use clap::Args;
use wb_model::{LayoutKey, LayoutSetting, layout_setting};

#[derive(Args, Debug, Clone, Default)]
#[command(next_help_heading = "Layout")]
pub struct LayoutArgs {
    #[arg(
        long,
        value_name = "free|row|column|grid|none",
        value_parser = |text: &str| layout_setting(LayoutKey::Arrange, text),
        help = "How the sections inside are placed: by hand, side by side, under each other, or in rows of --columns"
    )]
    arrange: Option<LayoutSetting>,
    #[arg(
        long,
        value_name = "N|none",
        value_parser = |text: &str| layout_setting(LayoutKey::Columns, text),
        help = "Sections in a row of a grid, from 1 to 8 [default: 3]"
    )]
    columns: Option<LayoutSetting>,
    #[arg(
        long,
        value_name = "manual|name|listed|none",
        value_parser = |text: &str| layout_setting(LayoutKey::Order, text),
        help = "The order of the arranged sections: as placed by hand, by name, or as the config lists them"
    )]
    order: Option<LayoutSetting>,
    #[arg(
        long,
        value_name = "stretch|start|none",
        value_parser = |text: &str| layout_setting(LayoutKey::Align, text),
        help = "Whether arranged sections are stretched to fill their row and column, or keep their size"
    )]
    align: Option<LayoutSetting>,
    #[arg(
        long,
        value_name = "cards|compact|list|none",
        value_parser = |text: &str| layout_setting(LayoutKey::View, text),
        help = "How the notes show: whole cards, compact cards, or one line each"
    )]
    view: Option<LayoutSetting>,
    #[arg(
        long,
        value_name = "N|auto",
        value_parser = |text: &str| layout_setting(LayoutKey::CardColumns, text),
        help = "Columns the notes are laid out in, from 1 to 8; `auto` for as many as fit"
    )]
    card_columns: Option<LayoutSetting>,
    #[arg(
        long,
        value_name = "manual|title|title-desc|tag|date|date-desc|none",
        value_parser = |text: &str| layout_setting(LayoutKey::CardOrder, text),
        help = "The order of the notes: their own order (by hand), by title, by first tag, or by when each was made"
    )]
    card_order: Option<LayoutSetting>,
    #[arg(
        long,
        value_name = "fit|fill|N|none",
        value_parser = |text: &str| layout_setting(LayoutKey::Width, text),
        help = "Its width: as its content needs, as its parent gives, or a number"
    )]
    width: Option<LayoutSetting>,
    #[arg(
        long,
        value_name = "N|none",
        value_parser = |text: &str| layout_setting(LayoutKey::MinWidth, text),
        help = "The least width it may have"
    )]
    min_width: Option<LayoutSetting>,
    #[arg(
        long,
        value_name = "N|none",
        value_parser = |text: &str| layout_setting(LayoutKey::MaxWidth, text),
        help = "The most width it may have"
    )]
    max_width: Option<LayoutSetting>,
    #[arg(
        long,
        value_name = "fit|fill|N|none",
        value_parser = |text: &str| layout_setting(LayoutKey::Height, text),
        help = "Its height: as its content needs, as its parent gives, or a number"
    )]
    height: Option<LayoutSetting>,
    #[arg(
        long,
        value_name = "N|none",
        value_parser = |text: &str| layout_setting(LayoutKey::MinHeight, text),
        help = "The least height it may have"
    )]
    min_height: Option<LayoutSetting>,
    #[arg(
        long,
        value_name = "N|none",
        value_parser = |text: &str| layout_setting(LayoutKey::MaxHeight, text),
        help = "The most height it may have"
    )]
    max_height: Option<LayoutSetting>,
}

impl LayoutArgs {
    pub fn settings(self) -> Vec<LayoutSetting> {
        [
            self.arrange,
            self.columns,
            self.order,
            self.align,
            self.view,
            self.card_columns,
            self.card_order,
            self.width,
            self.min_width,
            self.max_width,
            self.height,
            self.min_height,
            self.max_height,
        ]
        .into_iter()
        .flatten()
        .collect()
    }
}
