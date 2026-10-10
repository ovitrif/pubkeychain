//! Streaming redaction of secret values (and common encodings of them) from child output.

use base64::Engine as _;

pub const MASK: &[u8] = b"[pkc:redacted]";

pub struct Redactor {
    patterns: Vec<Vec<u8>>,
    max_len: usize,
    pending: Vec<u8>,
}

fn url_encode(s: &[u8]) -> Vec<u8> {
    let mut out = Vec::new();
    for &b in s {
        if b.is_ascii_alphanumeric() || b"-_.~".contains(&b) {
            out.push(b);
        } else {
            out.extend_from_slice(format!("%{b:02X}").as_bytes());
        }
    }
    out
}

impl Redactor {
    pub fn new<'a>(secrets: impl IntoIterator<Item = &'a [u8]>) -> Self {
        let mut patterns: Vec<Vec<u8>> = Vec::new();
        for s in secrets {
            // Very short values (PINs, 2FA digits) would mangle ordinary output.
            if s.len() < 4 {
                continue;
            }
            patterns.push(s.to_vec());
            patterns.push(
                base64::engine::general_purpose::STANDARD
                    .encode(s)
                    .into_bytes(),
            );
            patterns.push(
                base64::engine::general_purpose::STANDARD
                    .encode(s)
                    .trim_end_matches('=')
                    .as_bytes()
                    .to_vec(),
            );
            patterns.push(
                base64::engine::general_purpose::URL_SAFE_NO_PAD
                    .encode(s)
                    .into_bytes(),
            );
            patterns.push(url_encode(s));
            patterns.push(hex::encode(s).into_bytes());
            if let Ok(text) = std::str::from_utf8(s) {
                patterns.push(
                    serde_json::to_string(text)
                        .unwrap_or_default()
                        .trim_matches('"')
                        .as_bytes()
                        .to_vec(),
                );
            }
        }
        patterns.retain(|p| p.len() >= 4);
        patterns.sort_by_key(|p| std::cmp::Reverse(p.len()));
        patterns.dedup();
        let max_len = patterns.iter().map(Vec::len).max().unwrap_or(0);
        Self {
            patterns,
            max_len,
            pending: Vec::new(),
        }
    }

    fn scrub(&self, buf: &[u8]) -> (Vec<u8>, usize) {
        // Returns redacted output plus the index up to which `buf` is final.
        let mut out = Vec::with_capacity(buf.len());
        let mut i = 0;
        let safe_until = buf.len().saturating_sub(self.max_len.saturating_sub(1));
        'outer: while i < buf.len() {
            for p in &self.patterns {
                if buf[i..].starts_with(p) {
                    out.extend_from_slice(MASK);
                    i += p.len();
                    continue 'outer;
                }
            }
            if i >= safe_until {
                // A pattern might start here and continue in the next chunk.
                if self.patterns.iter().any(|p| p.starts_with(&buf[i..])) {
                    return (out, i);
                }
            }
            out.push(buf[i]);
            i += 1;
        }
        (out, i)
    }

    /// Feed a chunk; returns the bytes safe to emit now.
    pub fn feed(&mut self, chunk: &[u8]) -> Vec<u8> {
        if self.patterns.is_empty() {
            return chunk.to_vec();
        }
        self.pending.extend_from_slice(chunk);
        let (out, consumed) = self.scrub(&self.pending);
        self.pending.drain(..consumed);
        out
    }

    pub fn finish(&mut self) -> Vec<u8> {
        let rest = std::mem::take(&mut self.pending);
        let mut out = Vec::new();
        let mut i = 0;
        'outer: while i < rest.len() {
            for p in &self.patterns {
                if rest[i..].starts_with(p) {
                    out.extend_from_slice(MASK);
                    i += p.len();
                    continue 'outer;
                }
            }
            out.push(rest[i]);
            i += 1;
        }
        out
    }

    pub fn redact_all(&mut self, data: &[u8]) -> Vec<u8> {
        let mut out = self.feed(data);
        out.extend(self.finish());
        out
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn redacts_across_chunks_and_encodings() {
        let secret = b"hunter2-very-secret";
        let mut r = Redactor::new([secret.as_slice()]);
        let mut out = r.feed(b"token=hunter2-ve");
        out.extend(r.feed(b"ry-secret done"));
        out.extend(r.finish());
        assert_eq!(String::from_utf8(out).unwrap(), "token=[pkc:redacted] done");

        let b64 = base64::engine::general_purpose::STANDARD.encode(secret);
        let mut r = Redactor::new([secret.as_slice()]);
        let out = r.redact_all(format!("auth {b64}").as_bytes());
        assert!(!String::from_utf8_lossy(&out).contains(&b64.trim_end_matches('=').to_string()));
    }

    #[test]
    fn passes_through_without_secrets() {
        let mut r = Redactor::new([b"abcdefgh".as_slice()]);
        assert_eq!(r.redact_all(b"nothing to see"), b"nothing to see");
    }
}
