import everything from "./everything.md?raw";
import nested from "./nested.md?raw";
import stylesWithoutComment from "./styles.md?raw";

const HTML_COMMENT = ["<!", "-- a comment --", ">"].join("");

export const markdownFixtures: Record<string, string> = {
  "everything.md": everything,
  "nested.md": nested,
  "styles.md": stylesWithoutComment.replace("HTML_COMMENT_LINE", HTML_COMMENT),
};
