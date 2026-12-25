using System;
using System.Collections.Generic;
using System.ComponentModel;
using System.Drawing;
using System.Drawing.Printing;
using System.IO;
using System.Runtime.InteropServices;
using System.Text;
using System.Text.RegularExpressions;
using System.Web.Script.Serialization;

namespace MagicFileBox.Printing
{
    internal static class NativeMethods
    {
        public const int FPDF_PRINTMODE_EMF = 0;

        public const int FPDF_ANNOT = 0x01;
        public const int FPDF_GRAYSCALE = 0x08;
        public const int FPDF_PRINTING = 0x800;

        public const uint FPDF_ERR_SUCCESS = 0;
        public const uint FPDF_ERR_PASSWORD = 4;

        public const int MM_TEXT = 1;
        public const int HORZRES = 8;
        public const int VERTRES = 10;
        public const int LOGPIXELSX = 88;
        public const int LOGPIXELSY = 90;
        public const int PHYSICALWIDTH = 110;
        public const int PHYSICALHEIGHT = 111;
        public const int PHYSICALOFFSETX = 112;
        public const int PHYSICALOFFSETY = 113;

        [DllImport("kernel32.dll", CharSet = CharSet.Unicode, SetLastError = true)]
        public static extern bool SetDllDirectory(string lpPathName);

        [DllImport("pdfium.dll", CallingConvention = CallingConvention.Winapi)]
        public static extern void FPDF_InitLibrary();

        [DllImport("pdfium.dll", CallingConvention = CallingConvention.Winapi)]
        public static extern void FPDF_DestroyLibrary();

        [DllImport("pdfium.dll", CallingConvention = CallingConvention.Winapi)]
        public static extern int FPDF_SetPrintMode(int mode);

        [DllImport("pdfium.dll", CallingConvention = CallingConvention.Winapi)]
        public static extern IntPtr FPDF_LoadMemDocument(IntPtr data_buf, int size, byte[] password);

        [DllImport("pdfium.dll", CallingConvention = CallingConvention.Winapi)]
        public static extern uint FPDF_GetLastError();

        [DllImport("pdfium.dll", CallingConvention = CallingConvention.Winapi)]
        public static extern uint FPDF_GetDocPermissions(IntPtr document);

        [DllImport("pdfium.dll", CallingConvention = CallingConvention.Winapi)]
        public static extern int FPDF_GetSecurityHandlerRevision(IntPtr document);

        [DllImport("pdfium.dll", CallingConvention = CallingConvention.Winapi)]
        public static extern int FPDF_GetPageCount(IntPtr document);

        [DllImport("pdfium.dll", CallingConvention = CallingConvention.Winapi)]
        public static extern int FPDF_GetPageSizeByIndex(
            IntPtr document,
            int page_index,
            out double width,
            out double height
        );

        [DllImport("pdfium.dll", CallingConvention = CallingConvention.Winapi)]
        public static extern IntPtr FPDF_LoadPage(IntPtr document, int page_index);

        [DllImport("pdfium.dll", CallingConvention = CallingConvention.Winapi)]
        public static extern double FPDF_GetPageWidth(IntPtr page);

        [DllImport("pdfium.dll", CallingConvention = CallingConvention.Winapi)]
        public static extern double FPDF_GetPageHeight(IntPtr page);

        [DllImport("pdfium.dll", CallingConvention = CallingConvention.Winapi)]
        public static extern int FPDF_RenderPage(
            IntPtr dc,
            IntPtr page,
            int start_x,
            int start_y,
            int size_x,
            int size_y,
            int rotate,
            int flags
        );

        [DllImport("pdfium.dll", CallingConvention = CallingConvention.Winapi)]
        public static extern void FPDF_ClosePage(IntPtr page);

        [DllImport("pdfium.dll", CallingConvention = CallingConvention.Winapi)]
        public static extern void FPDF_CloseDocument(IntPtr document);

        [DllImport("gdi32.dll")]
        public static extern int GetDeviceCaps(IntPtr hdc, int index);

        [DllImport("gdi32.dll")]
        public static extern int SaveDC(IntPtr hdc);

        [DllImport("gdi32.dll")]
        public static extern bool RestoreDC(IntPtr hdc, int nSavedDC);

        [DllImport("gdi32.dll")]
        public static extern int SetMapMode(IntPtr hdc, int iMode);

        [StructLayout(LayoutKind.Sequential)]
        public struct POINT
        {
            public int X;
            public int Y;
        }

        [DllImport("gdi32.dll")]
        public static extern bool SetViewportOrgEx(
            IntPtr hdc,
            int x,
            int y,
            out POINT lpPoint
        );

        [DllImport("gdi32.dll")]
        public static extern bool SetWindowOrgEx(
            IntPtr hdc,
            int x,
            int y,
            out POINT lpPoint
        );

        [DllImport("gdi32.dll")]
        public static extern int IntersectClipRect(
            IntPtr hdc,
            int left,
            int top,
            int right,
            int bottom
        );
    }

    internal sealed class DeviceCapsMetrics
    {
        public int DpiX;
        public int DpiY;
        public int HorzRes;
        public int VertRes;
        public int PhysicalWidth;
        public int PhysicalHeight;
        public int PhysicalOffsetX;
        public int PhysicalOffsetY;
    }

    internal sealed class PageRenderRect
    {
        public int DrawX;
        public int DrawY;
        public int DrawW;
        public int DrawH;
        public int ClipLeft;
        public int ClipTop;
        public int ClipRight;
        public int ClipBottom;
    }

    internal sealed class LoadedPdf : IDisposable
    {
        private GCHandle _handle;
        private byte[] _bytes;
        private byte[] _passwordBytes;
        public IntPtr Document { get; private set; }
        public int PageCount { get; private set; }
        public bool PrintAllowed { get; private set; }

        private LoadedPdf(byte[] bytes, GCHandle handle, IntPtr document, byte[] passwordBytes)
        {
            _bytes = bytes;
            _handle = handle;
            _passwordBytes = passwordBytes;
            Document = document;
            PageCount = NativeMethods.FPDF_GetPageCount(document);
            int secRev = NativeMethods.FPDF_GetSecurityHandlerRevision(document);
            uint perms = NativeMethods.FPDF_GetDocPermissions(document);
            PrintAllowed = (secRev < 0) || ((perms & 4u) != 0);
        }

        private static byte[] EncodePassword(string password, Encoding encoding)
        {
            if (string.IsNullOrEmpty(password)) return null;
            byte[] raw = encoding.GetBytes(password);
            byte[] terminated = new byte[raw.Length + 1];
            Buffer.BlockCopy(raw, 0, terminated, 0, raw.Length);
            terminated[raw.Length] = 0;
            return terminated;
        }

        public static LoadedPdf Open(string pdfFile, string password)
        {
            if (string.IsNullOrWhiteSpace(pdfFile) || !File.Exists(pdfFile))
            {
                throw new InvalidOperationException("找不到待打印的 PDF 文件。");
            }
            byte[] bytes = File.ReadAllBytes(pdfFile);
            if (bytes.Length == 0)
            {
                throw new InvalidOperationException("PDF 文件内容为空。");
            }
            GCHandle handle = GCHandle.Alloc(bytes, GCHandleType.Pinned);
            byte[] pwBytes = null;
            try
            {
                IntPtr ptr = handle.AddrOfPinnedObject();
                pwBytes = EncodePassword(password, Encoding.UTF8);
                IntPtr doc = NativeMethods.FPDF_LoadMemDocument(ptr, bytes.Length, pwBytes);
                if (doc == IntPtr.Zero && NativeMethods.FPDF_GetLastError() == NativeMethods.FPDF_ERR_PASSWORD && !string.IsNullOrEmpty(password))
                {
                    if (pwBytes != null) Array.Clear(pwBytes, 0, pwBytes.Length);
                    pwBytes = EncodePassword(password, Encoding.GetEncoding(1252));
                    doc = NativeMethods.FPDF_LoadMemDocument(ptr, bytes.Length, pwBytes);
                }
                if (doc == IntPtr.Zero)
                {
                    uint err = NativeMethods.FPDF_GetLastError();
                    if (err == NativeMethods.FPDF_ERR_PASSWORD)
                    {
                        throw new InvalidOperationException("此 PDF 受密码保护，密码无效或尚未解锁。");
                    }
                    throw new InvalidOperationException("无法解析 PDF 文件（错误码 " + err + "）。");
                }
                return new LoadedPdf(bytes, handle, doc, pwBytes);
            }
            catch
            {
                if (pwBytes != null) Array.Clear(pwBytes, 0, pwBytes.Length);
                if (handle.IsAllocated) handle.Free();
                throw;
            }
        }

        public void Dispose()
        {
            if (Document != IntPtr.Zero)
            {
                NativeMethods.FPDF_CloseDocument(Document);
                Document = IntPtr.Zero;
            }
            if (_passwordBytes != null)
            {
                Array.Clear(_passwordBytes, 0, _passwordBytes.Length);
                _passwordBytes = null;
            }
            if (_handle.IsAllocated)
            {
                _handle.Free();
            }
            _bytes = null;
        }
    }

    internal static class PrintLayoutMath
    {
        public static DeviceCapsMetrics ReadDeviceCaps(IntPtr hdc)
        {
            int dpiX = Math.Max(72, NativeMethods.GetDeviceCaps(hdc, NativeMethods.LOGPIXELSX));
            int dpiY = Math.Max(72, NativeMethods.GetDeviceCaps(hdc, NativeMethods.LOGPIXELSY));
            int horz = Math.Max(1, NativeMethods.GetDeviceCaps(hdc, NativeMethods.HORZRES));
            int vert = Math.Max(1, NativeMethods.GetDeviceCaps(hdc, NativeMethods.VERTRES));
            int physW = NativeMethods.GetDeviceCaps(hdc, NativeMethods.PHYSICALWIDTH);
            int physH = NativeMethods.GetDeviceCaps(hdc, NativeMethods.PHYSICALHEIGHT);
            int offX = Math.Max(0, NativeMethods.GetDeviceCaps(hdc, NativeMethods.PHYSICALOFFSETX));
            int offY = Math.Max(0, NativeMethods.GetDeviceCaps(hdc, NativeMethods.PHYSICALOFFSETY));

            if (physW <= 0) physW = horz + 2 * offX;
            if (physH <= 0) physH = vert + 2 * offY;

            return new DeviceCapsMetrics
            {
                DpiX = dpiX,
                DpiY = dpiY,
                HorzRes = horz,
                VertRes = vert,
                PhysicalWidth = physW,
                PhysicalHeight = physH,
                PhysicalOffsetX = offX,
                PhysicalOffsetY = offY,
            };
        }

        public static PageRenderRect ComputePageLayout(
            DeviceCapsMetrics caps,
            double pageWidthPt,
            double pageHeightPt,
            string layoutMode,
            string scaleMode,
            double marginMm
        )
        {
            double safePageW = pageWidthPt > 0 ? pageWidthPt : 595.28;
            double safePageH = pageHeightPt > 0 ? pageHeightPt : 841.89;

            if (string.Equals(layoutMode, "prebuilt", StringComparison.OrdinalIgnoreCase))
            {
                double physOriginX = -caps.PhysicalOffsetX;
                double physOriginY = -caps.PhysicalOffsetY;
                double pagePxAtDpiX = safePageW * caps.DpiX / 72.0;
                double pagePxAtDpiY = safePageH * caps.DpiY / 72.0;
                double fit = Math.Min(
                    caps.PhysicalWidth / pagePxAtDpiX,
                    caps.PhysicalHeight / pagePxAtDpiY
                );
                double drawWf = pagePxAtDpiX * fit;
                double drawHf = pagePxAtDpiY * fit;
                double drawXf = physOriginX + (caps.PhysicalWidth - drawWf) / 2.0;
                double drawYf = physOriginY + (caps.PhysicalHeight - drawHf) / 2.0;

                return new PageRenderRect
                {
                    DrawX = (int)Math.Round(drawXf),
                    DrawY = (int)Math.Round(drawYf),
                    DrawW = Math.Max(1, (int)Math.Round(drawWf)),
                    DrawH = Math.Max(1, (int)Math.Round(drawHf)),
                    ClipLeft = 0,
                    ClipTop = 0,
                    ClipRight = caps.HorzRes,
                    ClipBottom = caps.VertRes,
                };
            }

            double safeMargin = Math.Max(0.0, marginMm);
            double marginPxX = safeMargin * caps.DpiX / 25.4;
            double marginPxY = safeMargin * caps.DpiY / 25.4;

            double boxLeft = Math.Max(0.0, marginPxX - caps.PhysicalOffsetX);
            double boxTop = Math.Max(0.0, marginPxY - caps.PhysicalOffsetY);
            double boxRight = Math.Min((double)caps.HorzRes, caps.PhysicalWidth - caps.PhysicalOffsetX - marginPxX);
            double boxBottom = Math.Min((double)caps.VertRes, caps.PhysicalHeight - caps.PhysicalOffsetY - marginPxY);

            double boxW = boxRight - boxLeft;
            double boxH = boxBottom - boxTop;
            if (boxW < 10.0 || boxH < 10.0)
            {
                boxLeft = 0.0;
                boxTop = 0.0;
                boxRight = caps.HorzRes;
                boxBottom = caps.VertRes;
                boxW = caps.HorzRes;
                boxH = caps.VertRes;
            }

            double pageW_pxAtDpi = safePageW * caps.DpiX / 72.0;
            double pageH_pxAtDpi = safePageH * caps.DpiY / 72.0;
            double fitFactor = Math.Min(boxW / pageW_pxAtDpi, boxH / pageH_pxAtDpi);

            double factor;
            if (string.Equals(scaleMode, "actual", StringComparison.OrdinalIgnoreCase))
            {
                factor = 1.0;
            }
            else if (string.Equals(scaleMode, "shrink", StringComparison.OrdinalIgnoreCase))
            {
                factor = Math.Min(1.0, fitFactor);
            }
            else
            {
                factor = fitFactor;
            }

            double outW = pageW_pxAtDpi * factor;
            double outH = pageH_pxAtDpi * factor;
            double outX = boxLeft + (boxW - outW) / 2.0;
            double outY = boxTop + (boxH - outH) / 2.0;

            return new PageRenderRect
            {
                DrawX = (int)Math.Round(outX),
                DrawY = (int)Math.Round(outY),
                DrawW = Math.Max(1, (int)Math.Round(outW)),
                DrawH = Math.Max(1, (int)Math.Round(outH)),
                ClipLeft = Math.Max(0, (int)Math.Floor(boxLeft)),
                ClipTop = Math.Max(0, (int)Math.Floor(boxTop)),
                ClipRight = Math.Min(caps.HorzRes, (int)Math.Ceiling(boxRight)),
                ClipBottom = Math.Min(caps.VertRes, (int)Math.Ceiling(boxBottom)),
            };
        }

        public static int ResolveTrayIndex(
            IList<int> rawKinds,
            IList<string> sourceNames,
            string trayKey,
            int? trayId,
            string trayName,
            out string error
        )
        {
            error = null;
            if (string.IsNullOrEmpty(trayKey) || string.Equals(trayKey, "auto", StringComparison.OrdinalIgnoreCase))
            {
                return -1;
            }
            if (trayId.HasValue && trayId.Value > 0)
            {
                for (int i = 0; i < rawKinds.Count; i++)
                {
                    if (rawKinds[i] == trayId.Value)
                    {
                        return i;
                    }
                }
            }
            else if (!string.IsNullOrWhiteSpace(trayName))
            {
                string want = trayName.Trim();
                int match = -1;
                for (int i = 0; i < sourceNames.Count; i++)
                {
                    string candidate = (sourceNames[i] ?? string.Empty).Trim();
                    if (string.Equals(candidate, want, StringComparison.OrdinalIgnoreCase))
                    {
                        if (match >= 0)
                        {
                            error = "指定纸盒名称存在重名冲突，请刷新后重新选择或使用系统打印对话框。";
                            return -1;
                        }
                        match = i;
                    }
                }
                if (match >= 0) return match;
            }
            error = "指定纸盒不可用，请刷新后重新选择或使用系统打印对话框。";
            return -1;
        }
    }

    internal static class Program
    {
        private const string JsonMarker = "---MFB-JSON-START---";
        private static readonly JavaScriptSerializer Json = new JavaScriptSerializer { MaxJsonLength = 16 * 1024 * 1024 };

        private static string GetString(Dictionary<string, object> dict, string key, string fallback = "")
        {
            object val;
            if (dict != null && dict.TryGetValue(key, out val) && val != null)
            {
                return Convert.ToString(val) ?? fallback;
            }
            return fallback;
        }

        private static int GetInt(Dictionary<string, object> dict, string key, int fallback = 0)
        {
            object val;
            if (dict != null && dict.TryGetValue(key, out val) && val != null)
            {
                return Convert.ToInt32(val);
            }
            return fallback;
        }

        private static int? GetNullableInt(Dictionary<string, object> dict, string key)
        {
            object val;
            if (dict != null && dict.TryGetValue(key, out val) && val != null)
            {
                return Convert.ToInt32(val);
            }
            return null;
        }

        private static double GetDouble(Dictionary<string, object> dict, string key, double fallback = 0.0)
        {
            object val;
            if (dict != null && dict.TryGetValue(key, out val) && val != null)
            {
                return Convert.ToDouble(val);
            }
            return fallback;
        }

        private static bool GetBool(Dictionary<string, object> dict, string key, bool fallback = false)
        {
            object val;
            if (dict != null && dict.TryGetValue(key, out val) && val != null)
            {
                return Convert.ToBoolean(val);
            }
            return fallback;
        }

        private static List<int> GetIntList(Dictionary<string, object> dict, string key)
        {
            var result = new List<int>();
            object val;
            if (dict == null || !dict.TryGetValue(key, out val) || val == null) return result;
            var enumerable = val as System.Collections.IEnumerable;
            if (enumerable == null) return result;
            foreach (object item in enumerable)
            {
                if (item != null) result.Add(Convert.ToInt32(item));
            }
            return result;
        }

        private static void WriteJson(object payload)
        {
            Console.WriteLine(JsonMarker);
            Console.WriteLine(Json.Serialize(payload));
        }

        private static Dictionary<string, object> ReadInputJson()
        {
            string raw = Console.In.ReadToEnd();
            if (string.IsNullOrWhiteSpace(raw)) return new Dictionary<string, object>();
            raw = raw.Trim().TrimStart('\uFEFF');
            if (raw.Length == 0) return new Dictionary<string, object>();
            return Json.Deserialize<Dictionary<string, object>>(raw) ?? new Dictionary<string, object>();
        }

        private static PaperSize ResolvePaperSize(
            PrintDocument doc,
            string paperName,
            int paperKind,
            int widthHundredthsInch,
            int heightHundredthsInch
        )
        {
            foreach (PaperSize sz in doc.PrinterSettings.PaperSizes)
            {
                if (paperKind > 0 && (int)sz.RawKind == paperKind)
                {
                    return sz;
                }
            }
            string targetName = (paperName ?? string.Empty).Trim();
            if (targetName.Length > 0)
            {
                string pattern = @"\b" + Regex.Escape(targetName) + @"\b";
                foreach (PaperSize sz in doc.PrinterSettings.PaperSizes)
                {
                    string candidate = (sz.PaperName ?? string.Empty).Trim();
                    if (string.Equals(candidate, targetName, StringComparison.OrdinalIgnoreCase) ||
                        Regex.IsMatch(candidate, pattern, RegexOptions.IgnoreCase))
                    {
                        return sz;
                    }
                }
            }
            if (widthHundredthsInch > 0 && heightHundredthsInch > 0)
            {
                foreach (PaperSize sz in doc.PrinterSettings.PaperSizes)
                {
                    int sw = Math.Min(sz.Width, sz.Height);
                    int sh = Math.Max(sz.Width, sz.Height);
                    if (Math.Abs(sw - widthHundredthsInch) <= 15 && Math.Abs(sh - heightHundredthsInch) <= 15)
                    {
                        return sz;
                    }
                }
            }
            return new PaperSize(
                string.IsNullOrEmpty(targetName) ? "Custom" : targetName,
                Math.Max(100, widthHundredthsInch),
                Math.Max(100, heightHundredthsInch)
            );
        }

        private static int RunInspect(Dictionary<string, object> input)
        {
            string pdfFile = GetString(input, "pdfFile");
            string password = GetString(input, "password");
            using (var pdf = LoadedPdf.Open(pdfFile, password))
            {
                var sizes = new List<Dictionary<string, double>>(pdf.PageCount);
                for (int i = 0; i < pdf.PageCount; i++)
                {
                    double w = 0, h = 0;
                    if (NativeMethods.FPDF_GetPageSizeByIndex(pdf.Document, i, out w, out h) == 0)
                    {
                        w = 595.28;
                        h = 841.89;
                    }
                    sizes.Add(new Dictionary<string, double>
                    {
                        { "widthPt", Math.Round(w, 2) },
                        { "heightPt", Math.Round(h, 2) },
                    });
                }
                WriteJson(new Dictionary<string, object>
                {
                    { "ok", true },
                    { "pageCount", pdf.PageCount },
                    { "printAllowed", pdf.PrintAllowed },
                    { "pages", sizes },
                });
                return 0;
            }
        }

        private static int RunSelfTest()
        {
            int modeOk = NativeMethods.FPDF_SetPrintMode(NativeMethods.FPDF_PRINTMODE_EMF);
            if (modeOk == 0)
            {
                WriteJson(new Dictionary<string, object>
                {
                    { "ok", false },
                    { "error", "FPDF_SetPrintMode(FPDF_PRINTMODE_EMF) returned false" },
                });
                return 1;
            }

            string trayErr;
            int missingIdx = PrintLayoutMath.ResolveTrayIndex(
                new[] { 259 },
                new[] { "Tray 2" },
                "bin:258",
                258,
                "Tray 2",
                out trayErr
            );
            if (missingIdx != -1 || string.IsNullOrEmpty(trayErr) || !trayErr.Contains("指定纸盒不可用"))
            {
                WriteJson(new Dictionary<string, object>
                {
                    { "ok", false },
                    { "error", "Missing tray validation failed: " + (trayErr ?? "<null>") },
                });
                return 1;
            }

            int dupIdx = PrintLayoutMath.ResolveTrayIndex(
                new[] { 258, 259 },
                new[] { "Tray", "Tray" },
                "schema:Tray",
                null,
                "Tray",
                out trayErr
            );
            if (dupIdx != -1 || string.IsNullOrEmpty(trayErr))
            {
                WriteJson(new Dictionary<string, object>
                {
                    { "ok", false },
                    { "error", "Ambiguous tray validation failed" },
                });
                return 1;
            }

            // Verify A5 landscape 600 DPI layout math (210x148mm)
            var caps = new DeviceCapsMetrics
            {
                DpiX = 600,
                DpiY = 600,
                PhysicalWidth = (int)Math.Round(210.0 * 600.0 / 25.4),
                PhysicalHeight = (int)Math.Round(148.0 * 600.0 / 25.4),
                PhysicalOffsetX = 100,
                PhysicalOffsetY = 100,
                HorzRes = (int)Math.Round(210.0 * 600.0 / 25.4) - 200,
                VertRes = (int)Math.Round(148.0 * 600.0 / 25.4) - 200,
            };
            var prebuiltRect = PrintLayoutMath.ComputePageLayout(caps, 595.28, 419.53, "prebuilt", "fit", 0);
            if (prebuiltRect.DrawX != -100 || prebuiltRect.DrawY != -100 || prebuiltRect.DrawW <= prebuiltRect.DrawH)
            {
                WriteJson(new Dictionary<string, object>
                {
                    { "ok", false },
                    { "error", "Prebuilt landscape layout math mismatch" },
                });
                return 1;
            }

            // Verify A4 600 DPI source fit layout math with 0mm forced margin
            var a4Caps = new DeviceCapsMetrics
            {
                DpiX = 600,
                DpiY = 600,
                PhysicalWidth = 4961,
                PhysicalHeight = 7016,
                PhysicalOffsetX = 97,
                PhysicalOffsetY = 97,
                HorzRes = 4767,
                VertRes = 6822,
            };
            var a4FitRect = PrintLayoutMath.ComputePageLayout(a4Caps, 595.28, 841.89, "source", "fit", 0.0);
            if (
                a4FitRect.ClipLeft != 0 ||
                a4FitRect.ClipTop != 0 ||
                a4FitRect.ClipRight != 4767 ||
                a4FitRect.ClipBottom != 6822 ||
                a4FitRect.DrawW != 4767 ||
                Math.Abs((a4FitRect.DrawX + a4FitRect.DrawW / 2.0) - 4767 / 2.0) > 1.0
            )
            {
                WriteJson(new Dictionary<string, object>
                {
                    { "ok", false },
                    { "error", "A4 source fit layout math mismatch" },
                });
                return 1;
            }

            var actualRect = PrintLayoutMath.ComputePageLayout(caps, 595.28, 841.89, "source", "actual", 0.0);
            // At 600 DPI, 841.89 pt = 7015.75 px; clip covers printable area cleanly and horizontally centered.
            if (
                actualRect.DrawH < 6900 ||
                actualRect.ClipLeft != 0 ||
                actualRect.ClipTop != 0 ||
                actualRect.ClipRight != caps.HorzRes ||
                actualRect.ClipBottom != caps.VertRes ||
                Math.Abs((actualRect.DrawX + actualRect.DrawW / 2.0) - caps.HorzRes / 2.0) > 1.0
            )
            {
                WriteJson(new Dictionary<string, object>
                {
                    { "ok", false },
                    { "error", "Actual-size crop layout math mismatch" },
                });
                return 1;
            }

            WriteJson(new Dictionary<string, object>
            {
                { "ok", true },
                { "emfMode", modeOk != 0 },
                { "prebuiltW", prebuiltRect.DrawW },
                { "prebuiltH", prebuiltRect.DrawH },
                { "actualH", actualRect.DrawH },
            });
            return 0;
        }

        private static int RunPrint(Dictionary<string, object> input)
        {
            if (NativeMethods.FPDF_SetPrintMode(NativeMethods.FPDF_PRINTMODE_EMF) == 0)
            {
                WriteJson(new Dictionary<string, object> { { "ok", false }, { "error", "无法启用 Windows EMF 矢量打印模式。" } });
                return 0;
            }

            string pdfFile = GetString(input, "pdfFile");
            string password = GetString(input, "password");
            string deviceName = GetString(input, "deviceName");
            string documentName = GetString(input, "documentName", "Document");
            string layoutMode = GetString(input, "layoutMode", "source");
            string scaleMode = GetString(input, "scale", "fit");
            double marginMm = GetDouble(input, "marginMm", 0.0);
            string paperName = GetString(input, "paper", "A4");
            int paperKind = GetInt(input, "paperKind", 9);
            int widthHundredths = GetInt(input, "widthHundredthsInch", 827);
            int heightHundredths = GetInt(input, "heightHundredthsInch", 1169);
            bool landscape = GetBool(input, "landscape", false);
            int copies = Math.Max(1, Math.Min(99, GetInt(input, "copies", 1)));
            bool color = GetBool(input, "color", true);
            string duplex = GetString(input, "duplex", "simplex");
            string trayKey = GetString(input, "tray", "auto");
            int? trayId = GetNullableInt(input, "trayId");
            string trayName = GetString(input, "trayName");
            List<int> pages = GetIntList(input, "pages");

            using (var pdf = LoadedPdf.Open(pdfFile, password))
            {
                if (!pdf.PrintAllowed)
                {
                    WriteJson(new Dictionary<string, object> { { "ok", false }, { "error", "此 PDF 不允许打印。" } });
                    return 0;
                }
                if (pdf.PageCount <= 0)
                {
                    WriteJson(new Dictionary<string, object> { { "ok", false }, { "error", "PDF 不包含可打印页面。" } });
                    return 0;
                }
                if (pages.Count == 0)
                {
                    for (int i = 1; i <= pdf.PageCount; i++) pages.Add(i);
                }
                foreach (int p in pages)
                {
                    if (p < 1 || p > pdf.PageCount)
                    {
                        WriteJson(new Dictionary<string, object>
                        {
                            { "ok", false },
                            { "error", "页码范围超出 PDF 总页数（1–" + pdf.PageCount + "）。" },
                        });
                        return 0;
                    }
                }

                using (var doc = new PrintDocument())
                {
                    doc.PrintController = new StandardPrintController();
                    doc.OriginAtMargins = false;
                    doc.DocumentName = documentName;
                    doc.PrinterSettings.PrinterName = deviceName;
                    if (!doc.PrinterSettings.IsValid)
                    {
                        WriteJson(new Dictionary<string, object>
                        {
                            { "ok", false },
                            { "error", "打印机不可用或配置无效：" + deviceName },
                        });
                        return 0;
                    }

                    PaperSize selectedPaper = ResolvePaperSize(doc, paperName, paperKind, widthHundredths, heightHundredths);

                    var rawKinds = new List<int>();
                    var sourceNames = new List<string>();
                    var sourceList = new List<PaperSource>();
                    foreach (PaperSource src in doc.PrinterSettings.PaperSources)
                    {
                        rawKinds.Add((int)src.RawKind);
                        sourceNames.Add(src.SourceName ?? string.Empty);
                        sourceList.Add(src);
                    }
                    string trayError;
                    int trayIndex = PrintLayoutMath.ResolveTrayIndex(rawKinds, sourceNames, trayKey, trayId, trayName, out trayError);
                    if (!string.IsNullOrEmpty(trayError))
                    {
                        WriteJson(new Dictionary<string, object> { { "ok", false }, { "error", trayError } });
                        return 0;
                    }
                    PaperSource selectedSource = trayIndex >= 0 ? sourceList[trayIndex] : null;

                    doc.PrinterSettings.Copies = (short)copies;
                    if (doc.PrinterSettings.CanDuplex)
                    {
                        if (string.Equals(duplex, "longEdge", StringComparison.OrdinalIgnoreCase))
                        {
                            doc.PrinterSettings.Duplex = Duplex.Vertical;
                        }
                        else if (string.Equals(duplex, "shortEdge", StringComparison.OrdinalIgnoreCase))
                        {
                            doc.PrinterSettings.Duplex = Duplex.Horizontal;
                        }
                        else
                        {
                            doc.PrinterSettings.Duplex = Duplex.Simplex;
                        }
                    }
                    else
                    {
                        doc.PrinterSettings.Duplex = Duplex.Simplex;
                    }

                    var zeroMargins = new Margins(0, 0, 0, 0);
                    doc.DefaultPageSettings.Color = color;
                    doc.DefaultPageSettings.Landscape = landscape;
                    doc.DefaultPageSettings.PaperSize = selectedPaper;
                    doc.DefaultPageSettings.Margins = zeroMargins;
                    if (selectedSource != null)
                    {
                        doc.DefaultPageSettings.PaperSource = selectedSource;
                    }

                    int idx = 0;
                    int flags = NativeMethods.FPDF_ANNOT | NativeMethods.FPDF_PRINTING | (color ? 0 : NativeMethods.FPDF_GRAYSCALE);

                    doc.QueryPageSettings += (sender, e) =>
                    {
                        e.PageSettings.PaperSize = selectedPaper;
                        if (selectedSource != null)
                        {
                            e.PageSettings.PaperSource = selectedSource;
                        }
                        e.PageSettings.Margins = zeroMargins;
                        e.PageSettings.Landscape = landscape;
                        e.PageSettings.Color = color;
                    };

                    doc.PrintPage += (sender, e) =>
                    {
                        int pageIndex = pages[idx] - 1;
                        IntPtr page = NativeMethods.FPDF_LoadPage(pdf.Document, pageIndex);
                        if (page == IntPtr.Zero)
                        {
                            throw new InvalidOperationException("无法加载第 " + pages[idx] + " 页用于打印。");
                        }
                        try
                        {
                            double pageW = NativeMethods.FPDF_GetPageWidth(page);
                            double pageH = NativeMethods.FPDF_GetPageHeight(page);
                            IntPtr hdc = e.Graphics.GetHdc();
                            try
                            {
                                var caps = PrintLayoutMath.ReadDeviceCaps(hdc);
                                var rect = PrintLayoutMath.ComputePageLayout(caps, pageW, pageH, layoutMode, scaleMode, marginMm);
                                int saved = NativeMethods.SaveDC(hdc);
                                try
                                {
                                    NativeMethods.SetMapMode(hdc, NativeMethods.MM_TEXT);
                                    NativeMethods.POINT prevOrg;
                                    NativeMethods.SetViewportOrgEx(hdc, 0, 0, out prevOrg);
                                    NativeMethods.SetWindowOrgEx(hdc, 0, 0, out prevOrg);
                                    NativeMethods.IntersectClipRect(hdc, rect.ClipLeft, rect.ClipTop, rect.ClipRight, rect.ClipBottom);
                                    int ok = NativeMethods.FPDF_RenderPage(
                                        hdc,
                                        page,
                                        rect.DrawX,
                                        rect.DrawY,
                                        rect.DrawW,
                                        rect.DrawH,
                                        0,
                                        flags
                                    );
                                    if (ok == 0)
                                    {
                                        throw new InvalidOperationException("PDF 矢量渲染第 " + pages[idx] + " 页失败。");
                                    }
                                }
                                finally
                                {
                                    if (saved != 0) NativeMethods.RestoreDC(hdc, saved);
                                }
                            }
                            finally
                            {
                                e.Graphics.ReleaseHdc(hdc);
                            }
                        }
                        finally
                        {
                            NativeMethods.FPDF_ClosePage(page);
                        }
                        idx++;
                        e.HasMorePages = idx < pages.Count;
                    };

                    try
                    {
                        doc.Print();
                    }
                    catch (Win32Exception wex)
                    {
                        if (wex.NativeErrorCode == 1223)
                        {
                            WriteJson(new Dictionary<string, object>
                            {
                                { "ok", false },
                                { "cancelled", true },
                                { "error", "cancelled" },
                            });
                            return 0;
                        }
                        throw;
                    }

                    WriteJson(new Dictionary<string, object>
                    {
                        { "ok", true },
                        { "pageCount", pages.Count },
                        { "resolvedPaper", selectedPaper.PaperName ?? string.Empty },
                        { "resolvedPaperKind", (int)selectedPaper.RawKind },
                        { "resolvedTray", selectedSource != null ? (selectedSource.SourceName ?? string.Empty) : "auto" },
                        { "resolvedTrayKind", selectedSource != null ? (int)selectedSource.RawKind : 0 },
                    });
                    return 0;
                }
            }
        }

        public static int Main(string[] args)
        {
            Console.InputEncoding = new UTF8Encoding(false);
            Console.OutputEncoding = new UTF8Encoding(false);

            string exeDir = AppDomain.CurrentDomain.BaseDirectory;
            if (!string.IsNullOrEmpty(exeDir))
            {
                NativeMethods.SetDllDirectory(exeDir);
            }

            string mode = "--print";
            foreach (string arg in args)
            {
                if (arg == "--inspect" || arg == "--selftest" || arg == "--print")
                {
                    mode = arg;
                }
            }

            bool initialized = false;
            try
            {
                NativeMethods.FPDF_InitLibrary();
                initialized = true;

                if (mode == "--selftest")
                {
                    return RunSelfTest();
                }

                Dictionary<string, object> input = ReadInputJson();
                if (mode == "--inspect")
                {
                    return RunInspect(input);
                }
                return RunPrint(input);
            }
            catch (Exception ex)
            {
                WriteJson(new Dictionary<string, object>
                {
                    { "ok", false },
                    { "error", ex.Message },
                });
                return mode == "--selftest" ? 1 : 0;
            }
            finally
            {
                if (initialized)
                {
                    NativeMethods.FPDF_DestroyLibrary();
                }
            }
        }
    }
}
