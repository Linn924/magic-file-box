import word from "@/modules/word";
import text from "@/modules/text";
import excel from "@/modules/excel";
import ppt from "@/modules/ppt";
import pdf from "@/modules/pdf";
import ofd from "@/modules/ofd";
import image from "@/modules/image";
import tiff from "@/modules/tiff";
import zip from "@/modules/zip";
import { resolveLanguageMapping, type LanguageMappingRule } from "@shared/languageMapping";

export const previewModules = [word, text, excel, ppt, pdf, ofd, image, tiff, zip];
export function getPreviewModule(
  extension: string,
  fileName?: string,
  rules?: readonly LanguageMappingRule[],
) {
  const found = previewModules.find((module) =>
    module.extensions.includes(extension.toLowerCase()),
  );
  if (found) return found;
  if (fileName && rules?.length && resolveLanguageMapping(fileName, rules).kind === 'rule') {
    return text;
  }
  return undefined;
}
