cask "antler" do
  arch arm: "aarch64"

  version "1.4.0"
  sha256 "6eadf25f09f3ebaf4a0fbbc060b644c47472e7b9d80964f0e0f138219eec6d1c"

  url "https://github.com/debbyca/bear-margin/releases/download/mac-#{version}/Antler_#{version}_#{arch}.dmg"
  name "Antler"
  desc "Private Markdown, plain text, and JSON Canvas workspace"
  homepage "https://github.com/debbyca/bear-margin"

  depends_on arch: :arm64

  app "Antler.app"

  zap trash: [
    "~/Library/Application Support/com.dropboxbear.notes",
    "~/Library/Caches/com.dropboxbear.notes",
    "~/Library/Preferences/com.dropboxbear.notes.plist",
    "~/Library/WebKit/com.dropboxbear.notes",
  ]

  caveats <<~EOS
    Antler is currently unsigned (not notarized with Apple).
    If macOS blocks opening it on first launch, run:
      xattr -cr /Applications/Antler.app
  EOS
end
