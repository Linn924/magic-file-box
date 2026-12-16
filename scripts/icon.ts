import pngToIco from "png-to-ico";
import { writeFile } from "node:fs/promises";
// Convert the transparent application logo into Windows icon sizes.
await writeFile("assets/icon.ico", await pngToIco("assets/logo.png"));
