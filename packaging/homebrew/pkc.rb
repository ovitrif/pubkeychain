# Homebrew formula template for the `pkc` CLI (copy into a `homebrew-tap` repo under `Formula/pkc.rb`).
# Update `version` and `sha256` from the release's `SHA256SUMS.txt` when cutting a tag,
# or install directly from `main` with: `brew install --HEAD ./packaging/homebrew/pkc.rb`
class Pkc < Formula
  desc "KeePass (KDBX) keychain synced over Pubky, built for humans and AI agents"
  homepage "https://github.com/ovitrif/pubkeychain"
  license "MIT"
  head "https://github.com/ovitrif/pubkeychain.git", branch: "main"

  depends_on "node" => :build
  depends_on "pnpm" => :build
  depends_on "rust" => :build

  def install
    system "pnpm", "-C", "ui", "install", "--frozen-lockfile"
    system "pnpm", "-C", "ui", "build"
    system "cargo", "install", *std_cargo_args(path: ".")
  end

  test do
    assert_match "pkc", shell_output("#{bin}/pkc --help")
  end
end
