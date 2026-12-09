using System;
using System.Collections.Generic;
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

        private readonly string[] _initialPaths;
        private readonly CheckBox _chkInPlace;
        private readonly TextBox _txtLog;
        private readonly Label _lblStatus;

        public MainForm(string[] initialPaths)
        {
            _initialPaths = initialPaths ?? Array.Empty<string>();

            Text = "Chuyển thẻ Signature vào CHUKYDONVI (XML BHXH)";
            Size = new Size(720, 480);
            MinimumSize = new Size(600, 400);
            StartPosition = FormStartPosition.CenterScreen;
            Font = new Font("Segoe UI", 9.5f);
            AllowDrop = true;

            var lblTitle = new Label
            {
                Text = "Kéo thả file XML hoặc thư mục chứa file XML vào cửa sổ này, hoặc bấm nút bên dưới:",
                Location = new Point(16, 14),
                Size = new Size(670, 24),
                Anchor = AnchorStyles.Top | AnchorStyles.Left | AnchorStyles.Right
            };
            Controls.Add(lblTitle);

            var btnSelectFiles = new Button
            {
                Text = "Chọn file XML...",
                Location = new Point(16, 46),
                Size = new Size(140, 34)
            };
            btnSelectFiles.Click += OnSelectFilesClick;
            Controls.Add(btnSelectFiles);

            var btnSelectFolder = new Button
            {
                Text = "Chọn thư mục...",
                Location = new Point(168, 46),
                Size = new Size(140, 34)
            };
            btnSelectFolder.Click += OnSelectFolderClick;
            Controls.Add(btnSelectFolder);

            var btnClear = new Button
            {
                Text = "Xóa nhật ký",
                Location = new Point(586, 46),
                Size = new Size(100, 34),
                Anchor = AnchorStyles.Top | AnchorStyles.Right
            };
            btnClear.Click += delegate
            {
                _txtLog.Clear();
                _lblStatus.Text = "Đã xóa nhật ký.";
            };
            Controls.Add(btnClear);

            _chkInPlace = new CheckBox
            {
                Text = "Ghi đè trực tiếp lên file gốc (bỏ chọn để xuất file *_fixed.xml)",
                Location = new Point(16, 90),
                Size = new Size(520, 24),
                Checked = false
            };
            Controls.Add(_chkInPlace);

            _txtLog = new TextBox
            {
                Multiline = true,
                ReadOnly = true,
                ScrollBars = ScrollBars.Both,
                WordWrap = false,
                BackColor = Color.White,
                Font = new Font("Consolas", 9.5f),
                Location = new Point(16, 122),
                Size = new Size(670, 280),
                Anchor = AnchorStyles.Top | AnchorStyles.Bottom | AnchorStyles.Left | AnchorStyles.Right,
                AllowDrop = true
            };
            Controls.Add(_txtLog);

            _lblStatus = new Label
            {
                Text = "Sẵn sàng. Kéo thả file .xml vào đây để bắt đầu.",
                Location = new Point(16, 410),
                Size = new Size(670, 22),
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
                    ProcessPaths(_initialPaths);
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
                ProcessPaths(dropped);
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
                    ProcessPaths(dlg.FileNames);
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
                    ProcessPaths(new[] { dlg.SelectedPath });
                }
            }
        }

        private void AppendLog(string line)
        {
            _txtLog.AppendText(line + Environment.NewLine);
        }

        private void ProcessPaths(string[] paths)
        {
            var files = CollectXmlFiles(paths);
            if (files.Count == 0)
            {
                AppendLog("[CẢNH BÁO] Không tìm thấy file .xml nào.");
                _lblStatus.Text = "Không tìm thấy file .xml nào.";
                return;
            }

            int okCount = 0;
            int skipCount = 0;
            int errCount = 0;

            foreach (string filePath in files)
            {
                string fileName = Path.GetFileName(filePath);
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
                okCount, skipCount, errCount, files.Count);
            AppendLog("--- " + summary + " ---");
            _lblStatus.Text = summary;
        }

        private static List<string> CollectXmlFiles(string[] paths)
        {
            var result = new List<string>();
            foreach (string p in paths)
            {
                if (string.IsNullOrWhiteSpace(p)) continue;
                if (Directory.Exists(p))
                {
                    result.AddRange(Directory.GetFiles(p, "*.xml", SearchOption.TopDirectoryOnly));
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

            Match pairedMatch = ChukyPairedRegex.Match(xmlContent);
            if (pairedMatch.Success && SignatureRegex.IsMatch(pairedMatch.Groups[2].Value))
            {
                return new ProcessResult
                {
                    Changed = false,
                    Status = "skip",
                    Message = "Thẻ <Signature> đã nằm sẵn trong <CHUKYDONVI>.",
                    Content = xmlContent
                };
            }

            Match sigMatch = SignatureRegex.Match(xmlContent);
            if (!sigMatch.Success)
            {
                return new ProcessResult
                {
                    Changed = false,
                    Status = "skip",
                    Message = "Không tìm thấy thẻ <Signature> trong file XML.",
                    Content = xmlContent
                };
            }

            string signatureXml = sigMatch.Value;
            string updated = xmlContent.Remove(sigMatch.Index, sigMatch.Length);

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
