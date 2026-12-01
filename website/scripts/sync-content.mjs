// Keeps the changelog page in step with the app's CHANGELOG.md when the site is
// built from inside the main repository. When the site is built on its own
// (no parent CHANGELOG.md), the committed copy in content/ is used.
import { copyFileSync, existsSync } from "node:fs";

if (existsSync("../CHANGELOG.md")) {
  copyFileSync("../CHANGELOG.md", "content/changelog.md");
  console.log("content/changelog.md synced from ../CHANGELOG.md");
} else {
  console.log("No ../CHANGELOG.md; using the committed content/changelog.md");
}
