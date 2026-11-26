//! Streaming redaction of secret values (and common encodings of them) from child output.

use base64::Engine as _;
use zeroize::Zeroize;

pub const MASK: &[u8] = b"[pkc:redacted]";

pub struct Redactor {
    patterns: Vec<Vec<u8>>,
    max_len: usize,
    pending: Vec<u8>,
}

impl Drop for Redactor {
    fn drop(&mut self) {
        for p in &mut self.patterns {
            p.zeroize();
        }
        self.pending.zeroize();
    }
}

fn url_encode(s: &[u8], lower_hex: bool, space_as_plus: bool) -> Vec<u8> {
    let mut out = Vec::new();
    for &b in s {
        if b.is_ascii_alphanumeric() || b"-_.~".contains(&b) {
            out.push(b);
        } else if space_as_plus && b == b' ' {
            out.push(b'+');
        } else if lower_hex {
            out.extend_from_slice(format!("%{b:02x}").as_bytes());
        } else {
            out.extend_from_slice(format!("%{b:02X}").as_bytes());
        }
    }
    out
}

/// Add base64 encodings at byte-alignment offsets 0, 1 and 2 (so `base64(user:pass)` in Basic auth
/// or prefixed payloads are also caught), for both standard and URL-safe alphabets.
fn push_b64_variants(patterns: &mut Vec<Vec<u8>>, s: &[u8]) {
    let std_full = base64::engine::general_purpose::STANDARD.encode(s);
    patterns.push(std_full.as_bytes().to_vec());
    patterns.push(std_full.trim_end_matches('=').as_bytes().to_vec());

    let url_full = base64::engine::general_purpose::URL_SAFE.encode(s);
    patterns.push(url_full.as_bytes().to_vec());
    patterns.push(url_full.trim_end_matches('=').as_bytes().to_vec());

    // Offset-0 invariant prefix when trailing bytes follow `s` (e.g. `base64(token + ":x-oauth-basic")`).
    let whole_bytes = (s.len() / 3) * 3;
    if !s.len().is_multiple_of(3) && whole_bytes >= 6 {
        patterns.push(
            base64::engine::general_purpose::STANDARD
                .encode(&s[..whole_bytes])
                .into_bytes(),
        );
        patterns.push(
            base64::engine::general_purpose::URL_SAFE
                .encode(&s[..whole_bytes])
                .into_bytes(),
        );
    }

    // Shifted alignments: prefix with 1 or 2 dummy bytes and slice out the guaranteed-invariant
    // base64 characters that depend solely on `s`.
    if s.len() >= 6 {
        for pad in [1usize, 2usize] {
            let mut buf = vec![0u8; pad + s.len()];
            buf[pad..].copy_from_slice(s);
            let skip = (pad * 4).div_ceil(3); // 2 for pad=1, 3 for pad=2
            let total_full_chars = ((pad + s.len()) / 3) * 4;
            if total_full_chars > skip + 4 {
                for enc in [
                    base64::engine::general_purpose::STANDARD.encode(&buf),
                    base64::engine::general_purpose::URL_SAFE.encode(&buf),
                ] {
                    patterns.push(enc.as_bytes()[skip..total_full_chars].to_vec());
                }
            }
            buf.zeroize();
        }
    }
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
            push_b64_variants(&mut patterns, s);
            patterns.push(url_encode(s, false, false));
            patterns.push(url_encode(s, true, false));
            patterns.push(url_encode(s, false, true));
            patterns.push(url_encode(s, true, true));
            patterns.push(hex::encode(s).into_bytes());
            patterns.push(hex::encode_upper(s).into_bytes());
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
            let tail = &buf[i..];
            // Wait if a longer pattern could still match across the chunk boundary.
            if i >= safe_until
                && self
                    .patterns
                    .iter()
                    .any(|p| p.len() > tail.len() && p.starts_with(tail))
            {
                return (out, i);
            }
            for p in &self.patterns {
                if tail.starts_with(p) {
                    out.extend_from_slice(MASK);
                    i += p.len();
                    continue 'outer;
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
        let mut rest = std::mem::take(&mut self.pending);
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
        rest.zeroize();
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
    fn redacts_prefix_patterns_without_leaking_suffix_across_chunks() {
        // Standard base64 with `==` padding shares a prefix with the unpadded variant;
        // splitting right before `==` must still redact the full padded token.
        let secret = b"abcd"; // base64 = "YWJjZA=="
        let mut r = Redactor::new([secret.as_slice()]);
        let mut out = r.feed(b"x=YWJjZA");
        out.extend(r.feed(b"== y"));
        out.extend(r.finish());
        assert_eq!(String::from_utf8(out).unwrap(), "x=[pkc:redacted] y");

        // Two secrets where one is a prefix of the other.
        let mut r = Redactor::new([b"pass".as_slice(), b"password123".as_slice()]);
        let mut out = r.feed(b"val=pass");
        out.extend(r.feed(b"word123 end"));
        out.extend(r.finish());
        assert_eq!(String::from_utf8(out).unwrap(), "val=[pkc:redacted] end");
    }

    #[test]
    fn redacts_shifted_base64_uppercase_hex_and_lowercase_url() {
        let secret = b"tok_s3cr3t/val+1";
        let basic = base64::engine::general_purpose::STANDARD.encode(format!("user:{}", std::str::from_utf8(secret).unwrap()));
        let mut r = Redactor::new([secret.as_slice()]);
        let out = String::from_utf8(r.redact_all(basic.as_bytes())).unwrap();
        assert!(out.contains("[pkc:redacted]"), "basic auth not redacted: {out}");

        let upper_hex = hex::encode_upper(secret);
        let mut r = Redactor::new([secret.as_slice()]);
        assert_eq!(String::from_utf8(r.redact_all(upper_hex.as_bytes())).unwrap(), "[pkc:redacted]");

        let lower_url = "tok_s3cr3t%2fval%2b1";
        let mut r = Redactor::new([secret.as_slice()]);
        assert_eq!(String::from_utf8(r.redact_all(lower_url.as_bytes())).unwrap(), "[pkc:redacted]");

        // Offset-0 base64 with trailing bytes (e.g. curl -u '<40-char ghp_ token>:x-oauth-basic').
        let ghp = b"ghp_123456789012345678901234567890123456"; // 40 bytes, 40 % 3 == 1
        let trailing = base64::engine::general_purpose::STANDARD
            .encode(format!("{}:x-oauth-basic", std::str::from_utf8(ghp).unwrap()));
        let mut r = Redactor::new([ghp.as_slice()]);
        let out = String::from_utf8(r.redact_all(trailing.as_bytes())).unwrap();
        assert!(
            out.contains("[pkc:redacted]"),
            "offset-0 base64 with trailing bytes not redacted: {out}"
        );
    }

    #[test]
    fn streaming_equals_batch_for_arbitrary_chunk_splits() {
        let secrets = [b"s3cr3t-alpha!".as_slice(), b"s3cr3t-alpha!extended".as_slice(), b"a/b?c=d&e=f".as_slice()];
        let payload = format!(
            "raw={} ext={} b64={} hex={} url={} end",
            "s3cr3t-alpha!",
            "s3cr3t-alpha!extended",
            base64::engine::general_purpose::STANDARD.encode("s3cr3t-alpha!"),
            hex::encode_upper("a/b?c=d&e=f"),
            "a%2fb%3fc%3dd%26e%3df",
        );
        let bytes = payload.as_bytes();
        let expected = Redactor::new(secrets).redact_all(bytes);
        assert!(!String::from_utf8_lossy(&expected).contains("s3cr3t"));
        assert!(!String::from_utf8_lossy(&expected).contains("extended"));

        for step in [1usize, 2, 3, 5, 7, 13, 31] {
            let mut r = Redactor::new(secrets);
            let mut streamed = Vec::new();
            for chunk in bytes.chunks(step) {
                streamed.extend(r.feed(chunk));
            }
            streamed.extend(r.finish());
            assert_eq!(streamed, expected, "mismatch for chunk size {step}");
        }
    }

    #[test]
    fn passes_through_without_secrets() {
        let mut r = Redactor::new([b"abcdefgh".as_slice()]);
        assert_eq!(r.redact_all(b"nothing to see"), b"nothing to see");
    }
}
