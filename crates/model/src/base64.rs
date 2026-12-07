use alloc::string::String;
use alloc::vec::Vec;
use core::fmt;

use serde::de::{self, Visitor};
use serde::{Deserialize, Deserializer, Serialize, Serializer};

const ALPHABET: &[u8; 64] = b"ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
const PAD: char = '=';
const LOW_TWO: u8 = 0b11;
const LOW_FOUR: u8 = 0b1111;
const LOW_SIX: u8 = 0b11_1111;

#[derive(Debug, Clone, PartialEq, Eq, Default)]
#[cfg_attr(feature = "ts", derive(ts_rs::TS), ts(type = "string"))]
pub struct Base64Bytes(pub Vec<u8>);

#[must_use]
fn encode(bytes: &[u8]) -> String {
    let mut out = String::with_capacity(bytes.len().div_ceil(3) * 4);
    for chunk in bytes.chunks(3) {
        let [a, b, c] = [0, 1, 2].map(|at| chunk.get(at).copied().unwrap_or(0));
        let letters = [
            a >> 2,
            (a & LOW_TWO) << 4 | b >> 4,
            (b & LOW_FOUR) << 2 | c >> 6,
            c & LOW_SIX,
        ];
        for (at, letter) in letters.into_iter().enumerate() {
            out.push(if at <= chunk.len() {
                char::from(ALPHABET[usize::from(letter)])
            } else {
                PAD
            });
        }
    }
    out
}

fn value_of(letter: u8) -> Option<u8> {
    ALPHABET
        .iter()
        .position(|known| *known == letter)
        .and_then(|index| u8::try_from(index).ok())
}

#[must_use]
fn decode(text: &str) -> Option<Vec<u8>> {
    let letters = text.as_bytes();
    if !letters.len().is_multiple_of(4) {
        return None;
    }
    let groups = letters.len() / 4;
    let mut out = Vec::with_capacity(groups * 3);
    for (number, quad) in letters.chunks(4).enumerate() {
        let padding = quad
            .iter()
            .rev()
            .take_while(|letter| char::from(**letter) == PAD)
            .count();
        if padding > 2 || (padding > 0 && number + 1 != groups) {
            return None;
        }
        let mut values = [0u8; 4];
        for (at, letter) in quad[..4 - padding].iter().enumerate() {
            values[at] = value_of(*letter)?;
        }
        let [a, b, c, d] = values;
        let bytes = [
            a << 2 | b >> 4,
            (b & LOW_FOUR) << 4 | c >> 2,
            (c & LOW_TWO) << 6 | d,
        ];
        let kept = 3 - padding;
        if bytes[kept..].iter().any(|byte| *byte != 0) {
            return None;
        }
        out.extend_from_slice(&bytes[..kept]);
    }
    Some(out)
}

impl Serialize for Base64Bytes {
    fn serialize<S: Serializer>(&self, serializer: S) -> Result<S::Ok, S::Error> {
        serializer.serialize_str(&encode(&self.0))
    }
}

struct Base64Text;

impl Visitor<'_> for Base64Text {
    type Value = Base64Bytes;

    fn expecting(&self, formatter: &mut fmt::Formatter) -> fmt::Result {
        formatter.write_str("bytes written as standard base64 with padding")
    }

    fn visit_str<E: de::Error>(self, text: &str) -> Result<Base64Bytes, E> {
        decode(text)
            .map(Base64Bytes)
            .ok_or_else(|| E::invalid_value(de::Unexpected::Str("text"), &self))
    }
}

impl<'de> Deserialize<'de> for Base64Bytes {
    fn deserialize<D: Deserializer<'de>>(deserializer: D) -> Result<Base64Bytes, D::Error> {
        deserializer.deserialize_str(Base64Text)
    }
}

#[cfg(test)]
mod tests {
    use alloc::vec;

    use super::*;

    #[test]
    fn bytes_read_back_as_written_for_every_length_of_the_last_group() {
        for (bytes, written) in [
            (&b""[..], ""),
            (b"f", "Zg=="),
            (b"fo", "Zm8="),
            (b"foo", "Zm9v"),
            (b"foob", "Zm9vYg=="),
            (b"fooba", "Zm9vYmE="),
            (b"foobar", "Zm9vYmFy"),
        ] {
            assert_eq!(encode(bytes), written);
            assert_eq!(decode(written).as_deref(), Some(bytes));
        }
        let every: Vec<u8> = (0..=255).collect();
        assert_eq!(decode(&encode(&every)), Some(every));
    }

    #[test]
    fn text_that_is_not_padded_base64_is_refused() {
        for text in ["Zg", "Zg=", "Z===", "Zg==Zg==", "Zm9v!A==", "Zh=="] {
            assert_eq!(decode(text), None, "{text}");
        }
    }

    #[test]
    fn the_bytes_cross_as_one_string() {
        let bytes = Base64Bytes(vec![0x89, b'P', b'N', b'G']);
        let written = serde_json::to_value(&bytes).expect("json");
        assert_eq!(written, serde_json::json!("iVBORw=="));
        assert_eq!(
            serde_json::from_value::<Base64Bytes>(written).expect("bytes"),
            bytes
        );
        assert!(serde_json::from_value::<Base64Bytes>(serde_json::json!("Zg")).is_err());
    }
}
