# Homebrew cask template for Pubkeychain.app + bundled `pkc` CLI
# (copy into a `homebrew-tap` repo under `Casks/pubkeychain.rb` and fill in `version` and `sha256`
# from the GitHub Release's `SHA256SUMS.txt`).
cask "pubkeychain" do
  arch arm: "arm64"

  version "1.0.0"
  sha256 :no_check # Replace with the SHA-256 from SHA256SUMS.txt on release

  url "https://github.com/ovitrif/pubkeychain/releases/download/v#{version}/Pubkeychain_#{version}_#{arch}.dmg"
  name "Pubkeychain"
  desc "Open-source password manager for humans and AI agents, synced over Pubky"
  homepage "https://github.com/ovitrif/pubkeychain"

  depends_on arch: :arm64
  depends_on macos: ">= :big_sur"

  app "Pubkeychain.app"
  binary "#{appdir}/Pubkeychain.app/Contents/MacOS/pkc"

  caveats <<~EOS
    Pubkeychain.app is currently unsigned. On first launch, right-click the app
    and choose Open, or run:
      xattr -dr com.apple.quarantine /Applications/Pubkeychain.app
  EOS

  zap trash: [
    "~/Library/Application Support/dev.ovitrif.pubkeychain",
    "~/Library/Caches/dev.ovitrif.pubkeychain",
  ]
end
