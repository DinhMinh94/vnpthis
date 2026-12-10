using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.Drawing;
using System.IO;
using System.Text;
using System.Text.RegularExpressions;
using System.Windows.Forms;

namespace ChuyenSignatureXML
{
    internal static class Program
    {
        [STAThread]
        private static void Main(string[] args)
        {
            Application.EnableVisualStyles();
            Application.SetCompatibleTextRenderingDefault(false);
            Application.Run(new MainForm(args));
        }
    }

    internal sealed class ProcessResult
    {
        public bool Changed { get; set; }
        public string Status { get; set; }
        public string Message { get; set; }
        public string Content { get; set; }
    }

    internal sealed class MainForm : Form
    {
        private static readonly Regex SignatureRegex = new Regex(
            @"<((?:[a-zA-Z0-9_-]+:)?)Signature\b[^>]*>[\s\S]*?<\/\1Signature>",
            RegexOptions.Compiled);

        private static readonly Regex ChukySelfClosingRegex = new Regex(
            @"<CHUKYDONVI\b([^>]*)\/>",
            RegexOptions.Compiled);

        private static readonly Regex ChukyPairedRegex = new Regex(
            @"<CHUKYDONVI\b([^>]*)>([\s\S]*?)<\/CHUKYDONVI>",
            RegexOptions.Compiled);

        private static readonly Regex ClosingRootRegex = new Regex(
            @"<\/GIAMDINHHS>",
            RegexOptions.Compiled | RegexOptions.IgnoreCase);

        private static readonly Regex DanhSachHoSoRegex = new Regex(
            @"(<DANHSACHHOSO\b[^>]*>)([\s\S]*?)(<\/DANHSACHHOSO>)",
            RegexOptions.Compiled);

        private static readonly Regex HoSoItemRegex = new Regex(
            @"<HOSO\b[^>]*>[\s\S]*?<\/HOSO>",
            RegexOptions.Compiled);

        private static readonly Regex SoLuongHoSoRegex = new Regex(
            @"<SOLUONGHOSO>\s*\d+\s*<\/SOLUONGHOSO>",
            RegexOptions.Compiled);

        private static readonly Regex NilHoSoRegex = new Regex(
            @"<HOSO\b[^>]*\/>\s*",
            RegexOptions.Compiled);

        private readonly string[] _initialPaths;
        private readonly List<string> _pendingFiles = new List<string>();
        private readonly CheckBox _chkInPlace;
        private readonly CheckBox _chkOpenFolder;
        private readonly CheckBox _chkClearSigOnSplit;
        private readonly Button _btnConvert;
        private readonly Button _btnSplit;
        private readonly TextBox _txtLog;
        private readonly Label _lblStatus;

        public MainForm(string[] initialPaths)
        {
            _initialPaths = initialPaths ?? Array.Empty<string>();

            Text = "Chuyển thẻ Signature vào CHUKYDONVI (XML BHXH)";
            Size = new Size(760, 520);
            MinimumSize = new Size(740, 420);
            StartPosition = FormStartPosition.CenterScreen;
            Font = new Font("Segoe UI", 9.5f);
            AllowDrop = true;

            var lblTitle = new Label
            {
                Text = "Kéo thả file XML / thư mục vào đây hoặc bấm chọn file, sau đó chọn Chuyển đổi hoặc Tách & Chuyển đổi:",
                Location = new Point(16, 14),
                Size = new Size(716, 24),
                Anchor = AnchorStyles.Top | AnchorStyles.Left | AnchorStyles.Right
            };
            Controls.Add(lblTitle);

            var btnSelectFiles = new Button
            {
                Text = "Chọn file XML...",
                Location = new Point(16, 46),
                Size = new Size(125, 36)
            };
            btnSelectFiles.Click += OnSelectFilesClick;
            Controls.Add(btnSelectFiles);

            var btnSelectFolder = new Button
            {
                Text = "Chọn thư mục...",
                Location = new Point(148, 46),
                Size = new Size(125, 36)
            };
            btnSelectFolder.Click += OnSelectFolderClick;
            Controls.Add(btnSelectFolder);

            _btnConvert = new Button
            {
                Text = "Chuyển đổi",
                Location = new Point(280, 46),
                Size = new Size(145, 36),
                BackColor = Color.FromArgb(37, 99, 235),
                ForeColor = Color.White,
                FlatStyle = FlatStyle.Flat,
                Font = new Font("Segoe UI", 9.5f, FontStyle.Bold),
                Enabled = false
            };
            _btnConvert.FlatAppearance.BorderSize = 0;
            _btnConvert.Click += OnConvertClick;
            Controls.Add(_btnConvert);

            _btnSplit = new Button
            {
                Text = "Tách & Chuyển đổi",
                Location = new Point(432, 46),
                Size = new Size(155, 36),
                BackColor = Color.FromArgb(22, 163, 74),
                ForeColor = Color.White,
                FlatStyle = FlatStyle.Flat,
                Font = new Font("Segoe UI", 9.5f, FontStyle.Bold),
                Enabled = false
            };
            _btnSplit.FlatAppearance.BorderSize = 0;
            _btnSplit.Click += OnSplitClick;
            Controls.Add(_btnSplit);

            var btnClear = new Button
            {
                Text = "Xóa danh sách",
                Location = new Point(626, 46),
                Size = new Size(106, 36),
                Anchor = AnchorStyles.Top | AnchorStyles.Right
            };
            btnClear.Click += OnClearClick;
            Controls.Add(btnClear);

            _chkInPlace = new CheckBox
            {
                Text = "Ghi đè trực tiếp lên file gốc (bỏ chọn để xuất file *_fixed.xml)",
                Location = new Point(16, 90),
                Size = new Size(440, 22),
                Checked = false
            };
            Controls.Add(_chkInPlace);

            _chkOpenFolder = new CheckBox
            {
                Text = "Tự động mở nơi lưu sau khi chuyển",
                Location = new Point(465, 90),
                Size = new Size(260, 22),
                Checked = true,
                Anchor = AnchorStyles.Top | AnchorStyles.Right
            };
            Controls.Add(_chkOpenFolder);

            _chkClearSigOnSplit = new CheckBox
            {
                Text = "Xóa chữ ký cũ khi tách (<CHUKYDONVI />) để ký lại bằng SmartCA / USB Token",
                Location = new Point(16, 114),
                Size = new Size(560, 22),
                Checked = true
            };
            Controls.Add(_chkClearSigOnSplit);

            _txtLog = new TextBox
            {
                Multiline = true,
                ReadOnly = true,
                ScrollBars = ScrollBars.Both,
                WordWrap = false,
                BackColor = Color.White,
                Font = new Font("Consolas", 9.5f),
                Location = new Point(16, 142),
                Size = new Size(716, 294),
                Anchor = AnchorStyles.Top | AnchorStyles.Bottom | AnchorStyles.Left | AnchorStyles.Right,
                AllowDrop = true
            };
            Controls.Add(_txtLog);

            _lblStatus = new Label
            {
                Text = "Sẵn sàng. Chọn hoặc kéo thả file .xml vào đây.",
                Location = new Point(16, 444),
                Size = new Size(690, 24),
                Anchor = AnchorStyles.Bottom | AnchorStyles.Left | AnchorStyles.Right
            };
            Controls.Add(_lblStatus);

            DragEnter += OnFormDragEnter;
            DragDrop += OnFormDragDrop;
            _txtLog.DragEnter += OnFormDragEnter;
            _txtLog.DragDrop += OnFormDragDrop;

            Shown += delegate
            {
                if (_initialPaths.Length > 0)
                {
                    AddPathsToQueue(_initialPaths);
                    if (_pendingFiles.Count > 0)
                    {
                        RunConversion();
                    }
                }
            };
        }

        private void OnFormDragEnter(object sender, DragEventArgs e)
        {
            if (e.Data != null && e.Data.GetDataPresent(DataFormats.FileDrop))
            {
                e.Effect = DragDropEffects.Copy;
            }
        }

        private void OnFormDragDrop(object sender, DragEventArgs e)
        {
            if (e.Data == null) return;
            var dropped = e.Data.GetData(DataFormats.FileDrop) as string[];
            if (dropped != null && dropped.Length > 0)
            {
                AddPathsToQueue(dropped);
            }
        }

        private void OnSelectFilesClick(object sender, EventArgs e)
        {
            using (var dlg = new OpenFileDialog())
            {
                dlg.Filter = "XML Files (*.xml)|*.xml|All Files (*.*)|*.*";
                dlg.Multiselect = true;
                dlg.Title = "Chọn các file XML cần chuyển Signature vào CHUKYDONVI";
                if (dlg.ShowDialog(this) == DialogResult.OK)
                {
                    AddPathsToQueue(dlg.FileNames);
                }
            }
        }

        private void OnSelectFolderClick(object sender, EventArgs e)
        {
            using (var dlg = new FolderBrowserDialog())
            {
                dlg.Description = "Chọn thư mục chứa các file XML";
                if (dlg.ShowDialog(this) == DialogResult.OK)
                {
                    AddPathsToQueue(new[] { dlg.SelectedPath });
                }
            }
        }

        private void OnConvertClick(object sender, EventArgs e)
        {
            if (_pendingFiles.Count == 0)
            {
                MessageBox.Show(this, "Vui lòng chọn hoặc kéo thả ít nhất 1 file XML trước.", "Thông báo",
                    MessageBoxButtons.OK, MessageBoxIcon.Information);
                return;
            }
            RunConversion();
        }

        private void OnSplitClick(object sender, EventArgs e)
        {
            if (_pendingFiles.Count == 0)
            {
                MessageBox.Show(this, "Vui lòng chọn hoặc kéo thả ít nhất 1 file XML trước.", "Thông báo",
                    MessageBoxButtons.OK, MessageBoxIcon.Information);
                return;
            }
            RunSplit();
        }

        private void OnClearClick(object sender, EventArgs e)
        {
            _pendingFiles.Clear();
            _btnConvert.Enabled = false;
            _btnConvert.Text = "Chuyển đổi";
            _btnSplit.Enabled = false;
            _txtLog.Clear();
            _lblStatus.Text = "Đã xóa danh sách. Sẵn sàng chọn file mới.";
        }

        private void AppendLog(string line)
        {
            _txtLog.AppendText(line + Environment.NewLine);
        }

        private void AddPathsToQueue(string[] paths)
        {
            var found = CollectXmlFiles(paths);
            if (found.Count == 0)
            {
                AppendLog("[CẢNH BÁO] Không tìm thấy file .xml nào.");
                _lblStatus.Text = "Không tìm thấy file .xml nào.";
                return;
            }

            int added = 0;
            foreach (string file in found)
            {
                if (!_pendingFiles.Exists(p => string.Equals(p, file, StringComparison.OrdinalIgnoreCase)))
                {
                    _pendingFiles.Add(file);
                    added++;
                    AppendLog("[CHỜ XỬ LÝ] " + file);
                }
            }

            _btnConvert.Enabled = _pendingFiles.Count > 0;
            _btnConvert.Text = _pendingFiles.Count > 0
                ? string.Format("Chuyển đổi ({0} file)", _pendingFiles.Count)
                : "Chuyển đổi";
            _btnSplit.Enabled = _pendingFiles.Count > 0;
            _lblStatus.Text = string.Format("Đã thêm {0} file (Tổng chờ xử lý: {1} file). Chọn 'Chuyển đổi' hoặc 'Tách & Chuyển đổi'.",
                added, _pendingFiles.Count);
        }

        private void RunConversion()
        {
            int okCount = 0;
            int skipCount = 0;
            int errCount = 0;
            var outputFiles = new List<string>();
            var outputDirs = new HashSet<string>(StringComparer.OrdinalIgnoreCase);

            int total = _pendingFiles.Count;
            for (int i = 0; i < total; i++)
            {
                string filePath = _pendingFiles[i];
                string fileName = Path.GetFileName(filePath);
                _lblStatus.Text = string.Format("Đang xử lý {0}/{1}: {2}", i + 1, total, fileName);
                Application.DoEvents();
                try
                {
                    Encoding encoding;
                    string raw = ReadXmlPreserveBom(filePath, out encoding);
                    ProcessResult res = MoveSignatureToChukyDonVi(raw);

                    if (res.Changed)
                    {
                        string outPath = _chkInPlace.Checked ? filePath : BuildDefaultOutPath(filePath);
                        File.WriteAllText(outPath, res.Content, encoding);
                        okCount++;
                        outputFiles.Add(outPath);
                        string dir = Path.GetDirectoryName(outPath);
                        if (!string.IsNullOrEmpty(dir)) outputDirs.Add(dir);
                        AppendLog("[OK] " + fileName + " -> " + outPath);
                    }
                    else if (res.Status == "skip")
                    {
                        skipCount++;
                        AppendLog("[BỎ QUA] " + fileName + " : " + res.Message);
                    }
                    else
                    {
                        errCount++;
                        AppendLog("[LỖI] " + fileName + " : " + res.Message);
                    }
                }
                catch (Exception ex)
                {
                    errCount++;
                    AppendLog("[LỖI] " + fileName + " : " + ex.Message);
                }
            }

            string summary = string.Format(
                "Hoàn tất: {0} thành công, {1} bỏ qua, {2} lỗi (Tổng {3} file).",
                okCount, skipCount, errCount, _pendingFiles.Count);
            AppendLog("--- " + summary + " ---");
            _lblStatus.Text = summary;

            _pendingFiles.Clear();
            _btnConvert.Enabled = false;
            _btnConvert.Text = "Chuyển đổi";
            _btnSplit.Enabled = false;

            if (okCount > 0 && _chkOpenFolder.Checked)
            {
                OpenOutputLocations(outputFiles, outputDirs);
            }
        }

        private void RunSplit()
        {
            int totalInput = _pendingFiles.Count;
            int totalCreated = 0;
            int errCount = 0;
            var outputDirs = new HashSet<string>(StringComparer.OrdinalIgnoreCase);

            for (int i = 0; i < totalInput; i++)
            {
                string filePath = _pendingFiles[i];
                string fileName = Path.GetFileName(filePath);
                _lblStatus.Text = string.Format("Đang tách {0}/{1}: {2}", i + 1, totalInput, fileName);
                Application.DoEvents();

                try
                {
                    Encoding encoding;
                    string raw = ReadXmlPreserveBom(filePath, out encoding);
                    string prepared = _chkClearSigOnSplit.Checked
                        ? ClearSignatureForResign(raw)
                        : MoveSignatureToChukydonviForSplit(raw).Content;
                    List<string> splitContents = SplitXmlByHoso(prepared);

                    if (splitContents.Count == 0)
                    {
                        errCount++;
                        AppendLog("[LỖI] " + fileName + " : Không tìm thấy thẻ <HOSO> hợp lệ trong <DANHSACHHOSO>.");
                        continue;
                    }

                    string baseDir = Path.GetDirectoryName(filePath) ?? string.Empty;
                    string baseName = Path.GetFileNameWithoutExtension(filePath);
                    string ext = Path.GetExtension(filePath);
                    if (string.IsNullOrEmpty(ext)) ext = ".xml";

                    string outDir = Path.Combine(baseDir, baseName + "_tach");
                    Directory.CreateDirectory(outDir);
                    outputDirs.Add(outDir);

                    int padWidth = Math.Max(2, splitContents.Count.ToString().Length);
                    for (int idx = 0; idx < splitContents.Count; idx++)
                    {
                        string partName = baseName + "_" + (idx + 1).ToString().PadLeft(padWidth, '0') + ext;
                        string partPath = Path.Combine(outDir, partName);
                        File.WriteAllText(partPath, splitContents[idx], encoding);
                        totalCreated++;
                    }

                    string sigNote = _chkClearSigOnSplit.Checked
                        ? " (đã xóa chữ ký cũ về <CHUKYDONVI /> để ký lại)"
                        : "";
                    AppendLog(string.Format("[TÁCH & CHUYỂN OK] {0} -> {1} file{2} tại {3}", fileName, splitContents.Count, sigNote, outDir));
                }
                catch (Exception ex)
                {
                    errCount++;
                    AppendLog("[LỖI] " + fileName + " : " + ex.Message);
                }
            }

            string summary = string.Format(
                "Hoàn tất tách: tạo {0} file XML từ {1} file gốc ({2} lỗi).",
                totalCreated, totalInput, errCount);
            AppendLog("--- " + summary + " ---");
            _lblStatus.Text = summary;

            _pendingFiles.Clear();
            _btnConvert.Enabled = false;
            _btnConvert.Text = "Chuyển đổi";
            _btnSplit.Enabled = false;

            if (totalCreated > 0 && _chkOpenFolder.Checked)
            {
                OpenOutputLocations(new List<string>(), outputDirs);
            }
        }

        private static string ClearSignatureForResign(string raw)
        {
            if (string.IsNullOrWhiteSpace(raw)) return raw;
            string cleared = SignatureRegex.Replace(raw, string.Empty);
            cleared = ChukyPairedRegex.Replace(cleared, "<CHUKYDONVI />");
            cleared = ChukySelfClosingRegex.Replace(cleared, "<CHUKYDONVI />");
            return cleared;
        }

        private static ProcessResult MoveSignatureToChukydonviForSplit(string raw)
        {
            ProcessResult res = MoveSignatureToChukyDonVi(raw);
            return res.Changed ? res : new ProcessResult { Changed = false, Content = raw };
        }

        private static List<string> SplitXmlByHoso(string xmlContent)
        {
            var results = new List<string>();
            if (string.IsNullOrWhiteSpace(xmlContent)) return results;

            Match dsMatch = DanhSachHoSoRegex.Match(xmlContent);
            if (!dsMatch.Success) return results;

            string cleanInner = NilHoSoRegex.Replace(dsMatch.Groups[2].Value, string.Empty);
            MatchCollection hosoMatches = HoSoItemRegex.Matches(cleanInner);
            if (hosoMatches.Count == 0) return results;

            string prefix = xmlContent.Substring(0, dsMatch.Groups[2].Index);
            prefix = SoLuongHoSoRegex.Replace(prefix, "<SOLUONGHOSO>1</SOLUONGHOSO>", 1);
            string suffix = xmlContent.Substring(dsMatch.Groups[3].Index);

            foreach (Match m in hosoMatches)
            {
                results.Add(prefix + m.Value + suffix);
            }

            return results;
        }

        private static void OpenOutputLocations(List<string> outputFiles, HashSet<string> outputDirs)
        {
            try
            {
                if (outputFiles.Count == 1)
                {
                    Process.Start("explorer.exe", "/select,\"" + outputFiles[0] + "\"");
                }
                else
                {
                    foreach (string dir in outputDirs)
                    {
                        Process.Start("explorer.exe", "\"" + dir + "\"");
                    }
                }
            }
            catch
            {
                // Bỏ qua nếu không mở được Explorer
            }
        }

        private static List<string> CollectXmlFiles(string[] paths)
        {
            var result = new List<string>();
            foreach (string p in paths)
            {
                if (string.IsNullOrWhiteSpace(p)) continue;
                if (Directory.Exists(p))
                {
                    result.AddRange(Directory.GetFiles(p, "*.xml", SearchOption.AllDirectories));
                }
                else if (File.Exists(p) && string.Equals(Path.GetExtension(p), ".xml", StringComparison.OrdinalIgnoreCase))
                {
                    result.Add(p);
                }
            }
            return result;
        }

        private static string ReadXmlPreserveBom(string filePath, out Encoding encoding)
        {
            byte[] bytes = File.ReadAllBytes(filePath);
            bool hasBom = bytes.Length >= 3 && bytes[0] == 0xEF && bytes[1] == 0xBB && bytes[2] == 0xBF;
            encoding = new UTF8Encoding(hasBom);
            return hasBom
                ? Encoding.UTF8.GetString(bytes, 3, bytes.Length - 3)
                : Encoding.UTF8.GetString(bytes);
        }

        private static string BuildDefaultOutPath(string filePath)
        {
            string dir = Path.GetDirectoryName(filePath) ?? string.Empty;
            string name = Path.GetFileNameWithoutExtension(filePath);
            string ext = Path.GetExtension(filePath);
            if (string.IsNullOrEmpty(ext)) ext = ".xml";
            return Path.Combine(dir, name + "_fixed" + ext);
        }

        private static string NormalizeSignatureStructure(string signatureXml)
        {
            string normalized = signatureXml;
            normalized = Regex.Replace(normalized, @"(<(?:[a-zA-Z0-9_-]+:)?Signature\b[^>]*?)\s+Id=""[^""]*""", "$1");
            normalized = Regex.Replace(normalized, @"(<(?:[a-zA-Z0-9_-]+:)?SignatureProperties\b[^>]*?)\s+xmlns=""""", "$1");
            normalized = Regex.Replace(normalized, @"(<(?:[a-zA-Z0-9_-]+:)?SignatureProperty\b[^>]*?)\s+Target=""[^""]*""", "$1");
            return normalized;
        }

        private static ProcessResult MoveSignatureToChukyDonVi(string xmlContent)
        {
            if (string.IsNullOrWhiteSpace(xmlContent))
            {
                return new ProcessResult
                {
                    Changed = false,
                    Status = "error",
                    Message = "Nội dung XML rỗng hoặc không hợp lệ.",
                    Content = xmlContent
                };
            }

            string cleanedXml = NilHoSoRegex.Replace(xmlContent, string.Empty);
            bool removedNil = cleanedXml != xmlContent;

            Match pairedMatch = ChukyPairedRegex.Match(cleanedXml);
            if (pairedMatch.Success && SignatureRegex.IsMatch(pairedMatch.Groups[2].Value))
            {
                string existingSig = SignatureRegex.Match(pairedMatch.Groups[2].Value).Value;
                string normalizedExisting = NormalizeSignatureStructure(existingSig);
                if (normalizedExisting != existingSig || removedNil)
                {
                    string updatedExisting = cleanedXml.Replace(existingSig, normalizedExisting);
                    return new ProcessResult
                    {
                        Changed = true,
                        Status = "ok",
                        Message = removedNil
                            ? "Đã loại bỏ thẻ <HOSO nil> và chuẩn hóa cấu trúc <Signature>."
                            : "Đã chuẩn hóa cấu trúc <Signature> trong <CHUKYDONVI>.",
                        Content = updatedExisting
                    };
                }

                return new ProcessResult
                {
                    Changed = false,
                    Status = "skip",
                    Message = "Thẻ <Signature> đã nằm sẵn trong <CHUKYDONVI> và đúng cấu trúc.",
                    Content = cleanedXml
                };
            }

            Match sigMatch = SignatureRegex.Match(cleanedXml);
            if (!sigMatch.Success)
            {
                if (removedNil)
                {
                    return new ProcessResult
                    {
                        Changed = true,
                        Status = "ok",
                        Message = "Đã loại bỏ thẻ <HOSO nil>.",
                        Content = cleanedXml
                    };
                }
                return new ProcessResult
                {
                    Changed = false,
                    Status = "skip",
                    Message = "Không tìm thấy thẻ <Signature> trong file XML.",
                    Content = cleanedXml
                };
            }

            string signatureXml = NormalizeSignatureStructure(sigMatch.Value);
            string updated = cleanedXml.Remove(sigMatch.Index, sigMatch.Length);

            if (ChukySelfClosingRegex.IsMatch(updated))
            {
                updated = ChukySelfClosingRegex.Replace(updated, delegate(Match m)
                {
                    string attrs = m.Groups[1].Value.TrimEnd();
                    return "<CHUKYDONVI" + attrs + ">" + signatureXml + "</CHUKYDONVI>";
                }, 1);
            }
            else if (ChukyPairedRegex.IsMatch(updated))
            {
                updated = ChukyPairedRegex.Replace(updated, delegate(Match m)
                {
                    string attrs = m.Groups[1].Value;
                    string inner = m.Groups[2].Value.Trim();
                    return "<CHUKYDONVI" + attrs + ">" + inner + signatureXml + "</CHUKYDONVI>";
                }, 1);
            }
            else if (ClosingRootRegex.IsMatch(updated))
            {
                updated = ClosingRootRegex.Replace(updated, delegate(Match m)
                {
                    return "<CHUKYDONVI>" + signatureXml + "</CHUKYDONVI>" + m.Value;
                }, 1);
            }
            else
            {
                return new ProcessResult
                {
                    Changed = false,
                    Status = "error",
                    Message = "Không tìm thấy thẻ <CHUKYDONVI> hoặc </GIAMDINHHS>.",
                    Content = xmlContent
                };
            }

            return new ProcessResult
            {
                Changed = true,
                Status = "ok",
                Message = "Đã chuyển <Signature> vào trong <CHUKYDONVI>.",
                Content = updated
            };
        }
    }
}
