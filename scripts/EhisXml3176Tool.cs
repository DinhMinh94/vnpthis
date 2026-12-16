using System;
using System.Collections.Generic;
using System.Drawing;
using System.IO;
using System.Net;
using System.Net.Http;
using System.Net.Http.Headers;
using System.Security.Cryptography;
using System.Text;
using System.Text.RegularExpressions;
using System.Threading.Tasks;
using System.Web.Script.Serialization;
using System.Windows.Forms;

namespace EhisXml3176Tool
{
    static class Program
    {
        [STAThread]
        static void Main()
        {
            ServicePointManager.SecurityProtocol =
                SecurityProtocolType.Tls12 | SecurityProtocolType.Tls11 | SecurityProtocolType.Tls;
            Application.EnableVisualStyles();
            Application.SetCompatibleTextRenderingDefault(false);
            Application.Run(new MainForm());
        }
    }

    public class PatientRow
    {
        public string MaBN { get; set; }
        public string HoTen { get; set; }
        public string NamSinh { get; set; }
        public string MaQL { get; set; }
        public string NgayVao { get; set; }
        public string NgayRa { get; set; }
        public string TongChi { get; set; }
        public string DoiTuongText { get; set; }
        public string DoiTuongCode { get; set; }
        public string MaThe { get; set; }
        public string Bhtt { get; set; }
        public int LoaiBA { get; set; }
        public string LoaiText { get; set; }
    }

    public class FixFileItem
    {
        public string Name { get; set; }
        public string FullPath { get; set; }
        public string Status { get; set; }
        public string Message { get; set; }
    }

    public class FixResult
    {
        public bool Changed { get; set; }
        public string Status { get; set; }
        public string Message { get; set; }
        public string Content { get; set; }
    }

    public class SmartCaCert
    {
        public string CredentialId { get; set; }
        public string SerialNumber { get; set; }
        public string Subject { get; set; }
        public string Issuer { get; set; }
        public string ValidTo { get; set; }
        public string DeviceName { get; set; }
        public bool UsingTOTP { get; set; }
        public string Totp { get; set; }
    }

    public class MainForm : Form
    {
        private static readonly HttpClient http = new HttpClient { Timeout = TimeSpan.FromSeconds(30) };
        private static readonly JavaScriptSerializer json = new JavaScriptSerializer { MaxJsonLength = int.MaxValue };

        private readonly string configDir = Path.Combine(
            Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData),
            "EhisXml3176Tool");
        private string ConfigPath { get { return Path.Combine(configDir, "config.json"); } }

        private string authToken = "";

        // Auth controls
        private TextBox txtBaseUrl;
        private TextBox txtUser;
        private TextBox txtPass;
        private CheckBox chkRememberEhis;
        private Button btnLogin;
        private Button btnLogout;
        private Label lblAuthStatus;

        // Tab 1: Thanh toan
        private DateTimePicker dtpTuNgay;
        private DateTimePicker dtpDenNgay;
        private TextBox txtSearch;
        private ComboBox cboStatus;
        private CheckBox chkFixChukyOnDownload;
        private CheckBox chkOnlyBhyt;
        private Button btnFetchList;
        private Button btnBatchDownload;
        private Label lblTtStatus;
        private DataGridView dgvPatients;
        private List<PatientRow> allPatients = new List<PatientRow>();
        private List<PatientRow> filteredPatients = new List<PatientRow>();

        // Tab 2: Sua CHUKYDONVI
        private Button btnPickFiles;
        private Button btnClearFiles;
        private Button btnFixFiles;
        private Label lblFixSummary;
        private DataGridView dgvFixFiles;
        private List<FixFileItem> fixItems = new List<FixFileItem>();

        // Tab 3: Ky so SmartCA
        private Dictionary<string, Dictionary<string, string>> smartcaJar = new Dictionary<string, Dictionary<string, string>>(StringComparer.OrdinalIgnoreCase);
        private HttpClient smartcaHttp;
        private TextBox txtSmartCaUser;
        private TextBox txtSmartCaPass;
        private CheckBox chkRememberSmartCa;
        private Button btnSmartCaLogin;
        private Button btnSmartCaLogout;
        private Label lblSmartCaStatus;
        private ComboBox cboSmartCaCerts;
        private Button btnSmartCaPickFiles;
        private Button btnSmartCaClearFiles;
        private Button btnSmartCaSign;
        private CheckBox chkSmartCaFixChuky;
        private CheckBox chkSmartCaOverwrite;
        private Label lblSmartCaSignStatus;
        private DataGridView dgvSmartCaFiles;
        private List<SmartCaCert> smartCaCerts = new List<SmartCaCert>();
        private List<FixFileItem> smartCaItems = new List<FixFileItem>();

        // Tab 4: Gui cong BHXH
        private ComboBox cboBhxhDomain;
        private ComboBox cboBhxhEndpoint;
        private TextBox txtBhxhUser;
        private TextBox txtBhxhPass;
        private TextBox txtBhxhMaTinh;
        private TextBox txtBhxhMaCSKCB;
        private TextBox txtBhxhLoaiHoSo;
        private Button btnBhxhLogin;
        private Label lblBhxhAuthStatus;
        private Button btnBhxhPickFiles;
        private Button btnBhxhClearFiles;
        private Button btnBhxhSend;
        private Label lblBhxhSendStatus;
        private DataGridView dgvBhxhFiles;
        private List<FixFileItem> bhxhItems = new List<FixFileItem>();
        private CheckBox chkRememberBhxh;
        private string bhxhAccessToken = "";
        private string bhxhIdToken = "";
        private string bhxhPasswordHash = "";

        public MainForm()
        {
            Text = "Ehis XML 3176, Ký số SmartCA & Gửi cổng BHXH";
            Size = new Size(1120, 740);
            MinimumSize = new Size(920, 600);
            StartPosition = FormStartPosition.CenterScreen;
            Font = new Font("Segoe UI", 9.5f);
            BackColor = Color.FromArgb(248, 250, 252);

            var scaHandler = new HttpClientHandler
            {
                UseCookies = false,
                AllowAutoRedirect = false,
                AutomaticDecompression = DecompressionMethods.GZip | DecompressionMethods.Deflate
            };
            smartcaHttp = new HttpClient(scaHandler) { Timeout = TimeSpan.FromSeconds(300) };
            smartcaHttp.DefaultRequestHeaders.UserAgent.ParseAdd("Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/120.0.0.0 Safari/537.36");

            BuildUI();
            LoadConfig();
            if (!string.IsNullOrEmpty(authToken))
            {
                var _ = FetchPatientsAsync();
            }
        }

        private void BuildUI()
        {
            // Top Auth Panel
            var authPanel = new Panel
            {
                Dock = DockStyle.Top,
                Height = 84,
                BackColor = Color.White,
                Padding = new Padding(12, 10, 12, 8)
            };

            var lblUrl = new Label { Text = "Cổng Ehis:", Location = new Point(12, 14), AutoSize = true };
            txtBaseUrl = new TextBox { Text = "https://beta.dienbien.org.vn", Location = new Point(82, 11), Width = 230 };

            var lblU = new Label { Text = "Tài khoản:", Location = new Point(324, 14), AutoSize = true };
            txtUser = new TextBox { Location = new Point(394, 11), Width = 150 };

            var lblP = new Label { Text = "Mật khẩu:", Location = new Point(556, 14), AutoSize = true };
            txtPass = new TextBox { Location = new Point(622, 11), Width = 140, UseSystemPasswordChar = true };

            btnLogin = new Button
            {
                Text = "Đăng nhập",
                Location = new Point(774, 9),
                Size = new Size(100, 28),
                BackColor = Color.FromArgb(37, 99, 235),
                ForeColor = Color.White,
                FlatStyle = FlatStyle.Flat
            };
            btnLogin.FlatAppearance.BorderSize = 0;
            btnLogin.Click += async (s, e) => await LoginAsync();

            btnLogout = new Button
            {
                Text = "Đăng xuất",
                Location = new Point(882, 9),
                Size = new Size(90, 28),
                BackColor = Color.FromArgb(226, 232, 240),
                ForeColor = Color.FromArgb(15, 23, 42),
                FlatStyle = FlatStyle.Flat,
                Visible = false
            };
            btnLogout.FlatAppearance.BorderSize = 0;
            btnLogout.Click += (s, e) => Logout();

            lblAuthStatus = new Label
            {
                Text = "Chưa đăng nhập",
                Location = new Point(12, 48),
                AutoSize = true,
                ForeColor = Color.FromArgb(100, 116, 139)
            };

            chkRememberEhis = new CheckBox
            {
                Text = "Nhớ mật khẩu",
                Checked = true,
                AutoSize = true,
                Location = new Point(622, 46)
            };

            authPanel.Controls.AddRange(new Control[]
            {
                lblUrl, txtBaseUrl, lblU, txtUser, lblP, txtPass, btnLogin, btnLogout, lblAuthStatus, chkRememberEhis
            });

            // Tabs
            var tabs = new TabControl { Dock = DockStyle.Fill, Padding = new Point(12, 6) };

            // === TAB 1: THANH TOAN KHAM BENH ===
            var tab1 = new TabPage("Thanh toán khám bệnh (Tải nhanh XML)") { BackColor = Color.FromArgb(248, 250, 252), Padding = new Padding(10) };

            var filterPanel = new Panel { Dock = DockStyle.Top, Height = 92, BackColor = Color.White, Padding = new Padding(10) };
            var lblTu = new Label { Text = "Từ ngày:", Location = new Point(12, 14), AutoSize = true };
            dtpTuNgay = new DateTimePicker { Format = DateTimePickerFormat.Custom, CustomFormat = "dd/MM/yyyy", Location = new Point(72, 11), Width = 110 };

            var lblDen = new Label { Text = "Đến ngày:", Location = new Point(192, 14), AutoSize = true };
            dtpDenNgay = new DateTimePicker { Format = DateTimePickerFormat.Custom, CustomFormat = "dd/MM/yyyy", Location = new Point(260, 11), Width = 110 };

            var lblSearch = new Label { Text = "Tìm:", Location = new Point(380, 14), AutoSize = true };
            txtSearch = new TextBox { Location = new Point(416, 11), Width = 180 };
            txtSearch.TextChanged += (s, e) => ApplyPatientFilter();

            var lblSt = new Label { Text = "Trạng thái:", Location = new Point(606, 14), AutoSize = true };
            cboStatus = new ComboBox { Location = new Point(678, 11), Width = 135, DropDownStyle = ComboBoxStyle.DropDownList };
            cboStatus.Items.AddRange(new object[] { "Đã thanh toán", "Đang chờ", "Tất cả" });
            cboStatus.SelectedIndex = 0;
            cboStatus.SelectedIndexChanged += (s, e) => ApplyPatientFilter();

            btnFetchList = new Button
            {
                Text = "Lấy danh sách",
                Location = new Point(824, 9),
                Size = new Size(115, 28),
                BackColor = Color.FromArgb(37, 99, 235),
                ForeColor = Color.White,
                FlatStyle = FlatStyle.Flat
            };
            btnFetchList.FlatAppearance.BorderSize = 0;
            btnFetchList.Click += async (s, e) => await FetchPatientsAsync();

            chkFixChukyOnDownload = new CheckBox
            {
                Text = "Chuẩn hóa <CHUKYDONVI> khi tải",
                Checked = true,
                AutoSize = true,
                Location = new Point(12, 52)
            };

            chkOnlyBhyt = new CheckBox
            {
                Text = "Chỉ lấy đối tượng BHYT (bỏ qua Miễn phí)",
                Checked = true,
                AutoSize = true,
                Location = new Point(250, 52)
            };
            chkOnlyBhyt.CheckedChanged += (s, e) => ApplyPatientFilter();

            btnBatchDownload = new Button
            {
                Text = "Tải hàng loạt XML đã thanh toán",
                Location = new Point(540, 48),
                Size = new Size(240, 30),
                BackColor = Color.FromArgb(5, 150, 105),
                ForeColor = Color.White,
                FlatStyle = FlatStyle.Flat
            };
            btnBatchDownload.FlatAppearance.BorderSize = 0;
            btnBatchDownload.Click += async (s, e) => await BatchDownloadPatientsAsync();

            lblTtStatus = new Label { Text = "", Location = new Point(792, 54), AutoSize = true, ForeColor = Color.FromArgb(71, 85, 105) };

            filterPanel.Controls.AddRange(new Control[]
            {
                lblTu, dtpTuNgay, lblDen, dtpDenNgay, lblSearch, txtSearch, lblSt, cboStatus,
                btnFetchList, chkFixChukyOnDownload, chkOnlyBhyt, btnBatchDownload, lblTtStatus
            });

            dgvPatients = new DataGridView
            {
                Dock = DockStyle.Fill,
                AllowUserToAddRows = false,
                AllowUserToDeleteRows = false,
                ReadOnly = true,
                SelectionMode = DataGridViewSelectionMode.FullRowSelect,
                AutoSizeColumnsMode = DataGridViewAutoSizeColumnsMode.Fill,
                BackgroundColor = Color.White,
                RowHeadersVisible = false
            };
            dgvPatients.Columns.Add("STT", "STT");
            dgvPatients.Columns["STT"].MinimumWidth = 15;
            dgvPatients.Columns["STT"].Width = 15;
            dgvPatients.Columns["STT"].AutoSizeMode = DataGridViewAutoSizeColumnMode.None;
            dgvPatients.Columns["STT"].DefaultCellStyle.Alignment = DataGridViewContentAlignment.MiddleCenter;
            dgvPatients.Columns.Add("MaBN", "Mã BN");
            dgvPatients.Columns.Add("HoTen", "Họ và tên");
            dgvPatients.Columns.Add("Loai", "Loại");
            dgvPatients.Columns.Add("NamSinh", "Năm sinh");
            dgvPatients.Columns.Add("MaQL", "Mã QL");
            dgvPatients.Columns.Add("NgayVao", "Ngày vào");
            dgvPatients.Columns.Add("NgayRa", "Ngày thanh toán");
            dgvPatients.Columns.Add("TongChi", "Tổng chi");
            var btnCol = new DataGridViewButtonColumn { Name = "Action", HeaderText = "Thao tác", Text = "Tải XML", UseColumnTextForButtonValue = true };
            dgvPatients.Columns.Add(btnCol);
            dgvPatients.CellClick += async (s, e) =>
            {
                if (e.RowIndex >= 0 && e.ColumnIndex == dgvPatients.Columns["Action"].Index)
                {
                    await DownloadSinglePatientAsync(filteredPatients[e.RowIndex]);
                }
            };

            tab1.Controls.Add(dgvPatients);
            tab1.Controls.Add(filterPanel);

            // === TAB 2: SUA CHUKYDONVI ===
            var tab2 = new TabPage("Sửa CHUKYDONVI (Chọn file -> Sửa ghi đè ngay)") { BackColor = Color.FromArgb(248, 250, 252), Padding = new Padding(10) };

            var fixTop = new Panel { Dock = DockStyle.Top, Height = 86, BackColor = Color.White, Padding = new Padding(12) };
            var lblFixTitle = new Label
            {
                Text = "Chọn nhiều file XML cần sửa, sau đó bấm nút Sửa để ghi đè trực tiếp lên file cũ (không hỏi quyền thư mục).",
                Location = new Point(12, 12),
                AutoSize = true,
                ForeColor = Color.FromArgb(51, 65, 85)
            };

            btnPickFiles = new Button
            {
                Text = "Chọn nhiều file XML...",
                Location = new Point(12, 42),
                Size = new Size(180, 32),
                BackColor = Color.FromArgb(37, 99, 235),
                ForeColor = Color.White,
                FlatStyle = FlatStyle.Flat
            };
            btnPickFiles.FlatAppearance.BorderSize = 0;
            btnPickFiles.Click += (s, e) => PickXmlFiles();

            btnClearFiles = new Button
            {
                Text = "Xóa danh sách",
                Location = new Point(202, 42),
                Size = new Size(120, 32),
                BackColor = Color.FromArgb(226, 232, 240),
                ForeColor = Color.FromArgb(15, 23, 42),
                FlatStyle = FlatStyle.Flat
            };
            btnClearFiles.FlatAppearance.BorderSize = 0;
            btnClearFiles.Click += (s, e) =>
            {
                fixItems.Clear();
                RefreshFixGrid();
                lblFixSummary.Text = "Chưa chọn file nào.";
            };

            btnFixFiles = new Button
            {
                Text = "Sửa trực tiếp",
                Location = new Point(332, 42),
                Size = new Size(150, 32),
                BackColor = Color.FromArgb(5, 150, 105),
                ForeColor = Color.White,
                FlatStyle = FlatStyle.Flat
            };
            btnFixFiles.FlatAppearance.BorderSize = 0;
            btnFixFiles.Click += (s, e) => FixSelectedFilesInPlace();

            lblFixSummary = new Label
            {
                Text = "Chưa chọn file nào.",
                Location = new Point(496, 50),
                AutoSize = true,
                ForeColor = Color.FromArgb(15, 23, 42)
            };

            fixTop.Controls.AddRange(new Control[] { lblFixTitle, btnPickFiles, btnClearFiles, btnFixFiles, lblFixSummary });

            dgvFixFiles = new DataGridView
            {
                Dock = DockStyle.Fill,
                AllowUserToAddRows = false,
                AllowUserToDeleteRows = false,
                ReadOnly = true,
                SelectionMode = DataGridViewSelectionMode.FullRowSelect,
                AutoSizeColumnsMode = DataGridViewAutoSizeColumnsMode.Fill,
                BackgroundColor = Color.White,
                RowHeadersVisible = false
            };
            dgvFixFiles.Columns.Add("Name", "Tên file");
            dgvFixFiles.Columns.Add("Status", "Trạng thái");
            dgvFixFiles.Columns.Add("Message", "Chi tiết");
            dgvFixFiles.Columns.Add("Path", "Đường dẫn");

            tab2.Controls.Add(dgvFixFiles);
            tab2.Controls.Add(fixTop);

            // === TAB 3: KY SO SMARTCA ===
            var tab3 = new TabPage("Ký số SmartCA (smartca.vnpt.vn)") { BackColor = Color.FromArgb(248, 250, 252), Padding = new Padding(10) };

            var scaTop = new Panel { Dock = DockStyle.Top, Height = 174, BackColor = Color.White, Padding = new Padding(12) };
            var lblScaU = new Label { Text = "Tài khoản SmartCA:", Location = new Point(12, 14), AutoSize = true };
            txtSmartCaUser = new TextBox { Location = new Point(132, 11), Width = 170 };
            var lblScaP = new Label { Text = "Mật khẩu:", Location = new Point(314, 14), AutoSize = true };
            txtSmartCaPass = new TextBox { Location = new Point(380, 11), Width = 160, UseSystemPasswordChar = true };

            btnSmartCaLogin = new Button
            {
                Text = "Đăng nhập SmartCA",
                Location = new Point(552, 9),
                Size = new Size(145, 28),
                BackColor = Color.FromArgb(37, 99, 235),
                ForeColor = Color.White,
                FlatStyle = FlatStyle.Flat
            };
            btnSmartCaLogin.FlatAppearance.BorderSize = 0;
            btnSmartCaLogin.Click += async (s, e) => await LoginSmartCaAsync();

            btnSmartCaLogout = new Button
            {
                Text = "Thoát",
                Location = new Point(705, 9),
                Size = new Size(70, 28),
                BackColor = Color.FromArgb(226, 232, 240),
                ForeColor = Color.FromArgb(15, 23, 42),
                FlatStyle = FlatStyle.Flat,
                Visible = false
            };
            btnSmartCaLogout.FlatAppearance.BorderSize = 0;
            btnSmartCaLogout.Click += (s, e) => LogoutSmartCa();

            lblSmartCaStatus = new Label
            {
                Text = "Chưa đăng nhập SmartCA",
                Location = new Point(786, 14),
                AutoSize = true,
                ForeColor = Color.FromArgb(100, 116, 139)
            };

            var lblCert = new Label { Text = "Chứng thư số:", Location = new Point(12, 50), AutoSize = true };
            cboSmartCaCerts = new ComboBox { Location = new Point(132, 47), Width = 890, DropDownStyle = ComboBoxStyle.DropDownList };

            chkSmartCaFixChuky = new CheckBox
            {
                Text = "Tự động chuyển <Signature> vào <CHUKYDONVI> sau khi ký",
                Checked = true,
                AutoSize = true,
                Location = new Point(12, 86)
            };
            chkSmartCaOverwrite = new CheckBox
            {
                Text = "Ghi đè trực tiếp lên file gốc (bỏ chọn nếu muốn lưu sang thư mục khác)",
                Checked = true,
                AutoSize = true,
                Location = new Point(420, 86)
            };
            chkRememberSmartCa = new CheckBox
            {
                Text = "Nhớ mật khẩu",
                Checked = true,
                AutoSize = true,
                Location = new Point(880, 86)
            };

            btnSmartCaPickFiles = new Button
            {
                Text = "Chọn nhiều file XML...",
                Location = new Point(12, 122),
                Size = new Size(175, 32),
                BackColor = Color.FromArgb(37, 99, 235),
                ForeColor = Color.White,
                FlatStyle = FlatStyle.Flat
            };
            btnSmartCaPickFiles.FlatAppearance.BorderSize = 0;
            btnSmartCaPickFiles.Click += (s, e) => PickSmartCaFiles();

            btnSmartCaClearFiles = new Button
            {
                Text = "Xóa danh sách",
                Location = new Point(197, 122),
                Size = new Size(120, 32),
                BackColor = Color.FromArgb(226, 232, 240),
                ForeColor = Color.FromArgb(15, 23, 42),
                FlatStyle = FlatStyle.Flat
            };
            btnSmartCaClearFiles.FlatAppearance.BorderSize = 0;
            btnSmartCaClearFiles.Click += (s, e) =>
            {
                smartCaItems.Clear();
                RefreshSmartCaGrid();
                lblSmartCaSignStatus.Text = "Chưa chọn file nào.";
            };

            btnSmartCaSign = new Button
            {
                Text = "Ký số SmartCA",
                Location = new Point(327, 122),
                Size = new Size(160, 32),
                BackColor = Color.FromArgb(5, 150, 105),
                ForeColor = Color.White,
                FlatStyle = FlatStyle.Flat
            };
            btnSmartCaSign.FlatAppearance.BorderSize = 0;
            btnSmartCaSign.Click += async (s, e) => await SignSmartCaFilesAsync();

            lblSmartCaSignStatus = new Label
            {
                Text = "Chưa chọn file nào.",
                Location = new Point(500, 130),
                AutoSize = true,
                ForeColor = Color.FromArgb(15, 23, 42)
            };

            scaTop.Controls.AddRange(new Control[]
            {
                lblScaU, txtSmartCaUser, lblScaP, txtSmartCaPass, btnSmartCaLogin, btnSmartCaLogout, lblSmartCaStatus,
                lblCert, cboSmartCaCerts, chkSmartCaFixChuky, chkSmartCaOverwrite, chkRememberSmartCa,
                btnSmartCaPickFiles, btnSmartCaClearFiles, btnSmartCaSign, lblSmartCaSignStatus
            });

            dgvSmartCaFiles = new DataGridView
            {
                Dock = DockStyle.Fill,
                AllowUserToAddRows = false,
                AllowUserToDeleteRows = false,
                ReadOnly = true,
                SelectionMode = DataGridViewSelectionMode.FullRowSelect,
                AutoSizeColumnsMode = DataGridViewAutoSizeColumnsMode.Fill,
                BackgroundColor = Color.White,
                RowHeadersVisible = false
            };
            dgvSmartCaFiles.Columns.Add("STT", "STT");
            dgvSmartCaFiles.Columns["STT"].MinimumWidth = 15;
            dgvSmartCaFiles.Columns["STT"].Width = 15;
            dgvSmartCaFiles.Columns["STT"].AutoSizeMode = DataGridViewAutoSizeColumnMode.None;
            dgvSmartCaFiles.Columns["STT"].DefaultCellStyle.Alignment = DataGridViewContentAlignment.MiddleCenter;
            dgvSmartCaFiles.Columns.Add("Name", "Tên file");
            dgvSmartCaFiles.Columns.Add("Status", "Trạng thái");
            dgvSmartCaFiles.Columns.Add("Message", "Chi tiết");
            dgvSmartCaFiles.Columns.Add("Path", "Đường dẫn");

            tab3.Controls.Add(dgvSmartCaFiles);
            tab3.Controls.Add(scaTop);

            // === TAB 4: GUI CONG BHXH ===
            var tab4 = new TabPage("Gửi cổng BHXH (egw.baohiemxahoi.gov.vn)") { BackColor = Color.FromArgb(248, 250, 252), Padding = new Padding(10) };

            var bhxhTop = new Panel { Dock = DockStyle.Top, Height = 160, BackColor = Color.White, Padding = new Padding(12) };
            var lblBDom = new Label { Text = "Cổng BHXH:", Location = new Point(12, 14), AutoSize = true };
            cboBhxhDomain = new ComboBox { Location = new Point(92, 11), Width = 240, DropDownStyle = ComboBoxStyle.DropDownList };
            cboBhxhDomain.Items.AddRange(new object[] { "https://egw.baohiemxahoi.gov.vn/api", "https://daotaoegw.baohiemxahoi.gov.vn/api" });
            cboBhxhDomain.SelectedIndex = 0;

            var lblBEp = new Label { Text = "API:", Location = new Point(342, 14), AutoSize = true };
            cboBhxhEndpoint = new ComboBox { Location = new Point(372, 11), Width = 195, DropDownStyle = ComboBoxStyle.DropDownList };
            cboBhxhEndpoint.Items.AddRange(new object[] { "qd130/guiHoSoXmlQD3176", "qd130/guiHoSoXmlQD4750" });
            cboBhxhEndpoint.SelectedIndex = 0;

            var lblBU = new Label { Text = "Tài khoản:", Location = new Point(578, 14), AutoSize = true };
            txtBhxhUser = new TextBox { Location = new Point(646, 11), Width = 115 };
            var lblBP = new Label { Text = "Mật khẩu:", Location = new Point(770, 14), AutoSize = true };
            txtBhxhPass = new TextBox { Location = new Point(834, 11), Width = 115, UseSystemPasswordChar = true };

            btnBhxhLogin = new Button
            {
                Text = "Lấy Token",
                Location = new Point(958, 9),
                Size = new Size(100, 28),
                BackColor = Color.FromArgb(37, 99, 235),
                ForeColor = Color.White,
                FlatStyle = FlatStyle.Flat
            };
            btnBhxhLogin.FlatAppearance.BorderSize = 0;
            btnBhxhLogin.Click += async (s, e) => await LoginBhxhAsync();

            var lblBTinh = new Label { Text = "Mã tỉnh:", Location = new Point(12, 50), AutoSize = true };
            txtBhxhMaTinh = new TextBox { Location = new Point(92, 47), Width = 70 };
            var lblBCskcb = new Label { Text = "Mã CSKCB:", Location = new Point(174, 50), AutoSize = true };
            txtBhxhMaCSKCB = new TextBox { Location = new Point(248, 47), Width = 95 };
            var lblBLoai = new Label { Text = "Loại HS:", Location = new Point(354, 50), AutoSize = true };
            txtBhxhLoaiHoSo = new TextBox { Text = "130", Location = new Point(410, 47), Width = 45 };

            lblBhxhAuthStatus = new Label
            {
                Text = "Chưa lấy token BHXH",
                Location = new Point(470, 50),
                AutoSize = true,
                ForeColor = Color.FromArgb(100, 116, 139)
            };

            chkRememberBhxh = new CheckBox
            {
                Text = "Nhớ mật khẩu BHXH",
                Checked = true,
                AutoSize = true,
                Location = new Point(12, 74)
            };

            btnBhxhPickFiles = new Button
            {
                Text = "Chọn nhiều file XML...",
                Location = new Point(12, 100),
                Size = new Size(175, 32),
                BackColor = Color.FromArgb(37, 99, 235),
                ForeColor = Color.White,
                FlatStyle = FlatStyle.Flat
            };
            btnBhxhPickFiles.FlatAppearance.BorderSize = 0;
            btnBhxhPickFiles.Click += (s, e) => PickBhxhFiles();

            btnBhxhClearFiles = new Button
            {
                Text = "Xóa danh sách",
                Location = new Point(197, 100),
                Size = new Size(120, 32),
                BackColor = Color.FromArgb(226, 232, 240),
                ForeColor = Color.FromArgb(15, 23, 42),
                FlatStyle = FlatStyle.Flat
            };
            btnBhxhClearFiles.FlatAppearance.BorderSize = 0;
            btnBhxhClearFiles.Click += (s, e) =>
            {
                bhxhItems.Clear();
                RefreshBhxhGrid();
                lblBhxhSendStatus.Text = "Chưa chọn file nào.";
            };

            btnBhxhSend = new Button
            {
                Text = "Gửi cổng BHXH",
                Location = new Point(327, 100),
                Size = new Size(160, 32),
                BackColor = Color.FromArgb(5, 150, 105),
                ForeColor = Color.White,
                FlatStyle = FlatStyle.Flat
            };
            btnBhxhSend.FlatAppearance.BorderSize = 0;
            btnBhxhSend.Click += async (s, e) => await SendBhxhFilesAsync();

            lblBhxhSendStatus = new Label
            {
                Text = "Chưa chọn file nào.",
                Location = new Point(500, 108),
                AutoSize = true,
                ForeColor = Color.FromArgb(15, 23, 42)
            };

            bhxhTop.Controls.AddRange(new Control[]
            {
                lblBDom, cboBhxhDomain, lblBEp, cboBhxhEndpoint, lblBU, txtBhxhUser, lblBP, txtBhxhPass, btnBhxhLogin,
                lblBTinh, txtBhxhMaTinh, lblBCskcb, txtBhxhMaCSKCB, lblBLoai, txtBhxhLoaiHoSo, lblBhxhAuthStatus, chkRememberBhxh,
                btnBhxhPickFiles, btnBhxhClearFiles, btnBhxhSend, lblBhxhSendStatus
            });

            dgvBhxhFiles = new DataGridView
            {
                Dock = DockStyle.Fill,
                AllowUserToAddRows = false,
                AllowUserToDeleteRows = false,
                ReadOnly = true,
                SelectionMode = DataGridViewSelectionMode.FullRowSelect,
                AutoSizeColumnsMode = DataGridViewAutoSizeColumnsMode.Fill,
                BackgroundColor = Color.White,
                RowHeadersVisible = false
            };
            dgvBhxhFiles.Columns.Add("STT", "STT");
            dgvBhxhFiles.Columns["STT"].MinimumWidth = 15;
            dgvBhxhFiles.Columns["STT"].Width = 15;
            dgvBhxhFiles.Columns["STT"].AutoSizeMode = DataGridViewAutoSizeColumnMode.None;
            dgvBhxhFiles.Columns["STT"].DefaultCellStyle.Alignment = DataGridViewContentAlignment.MiddleCenter;
            dgvBhxhFiles.Columns.Add("Name", "Tên file");
            dgvBhxhFiles.Columns.Add("Status", "Trạng thái");
            dgvBhxhFiles.Columns.Add("Message", "Thông điệp / Mã GD");
            dgvBhxhFiles.Columns.Add("Path", "Đường dẫn");

            tab4.Controls.Add(dgvBhxhFiles);
            tab4.Controls.Add(bhxhTop);

            tabs.TabPages.Add(tab1);
            tabs.TabPages.Add(tab3);
            tabs.TabPages.Add(tab4);

            Controls.Add(tabs);
            Controls.Add(authPanel);
        }

        private static string EncodeSecret(string plain)
        {
            if (string.IsNullOrEmpty(plain)) return "";
            return Convert.ToBase64String(Encoding.UTF8.GetBytes(plain));
        }

        private static string DecodeSecret(string b64)
        {
            if (string.IsNullOrEmpty(b64)) return "";
            try { return Encoding.UTF8.GetString(Convert.FromBase64String(b64)); }
            catch { return ""; }
        }

        private void LoadConfig()
        {
            try
            {
                if (!File.Exists(ConfigPath)) return;
                var data = json.Deserialize<Dictionary<string, object>>(File.ReadAllText(ConfigPath, Encoding.UTF8));
                if (data == null) return;
                if (data.ContainsKey("baseUrl")) txtBaseUrl.Text = Convert.ToString(data["baseUrl"]);
                if (data.ContainsKey("userName")) txtUser.Text = Convert.ToString(data["userName"]);
                if (data.ContainsKey("rememberEhis")) chkRememberEhis.Checked = Convert.ToBoolean(data["rememberEhis"]);
                if (chkRememberEhis.Checked && data.ContainsKey("ehisPass")) txtPass.Text = DecodeSecret(Convert.ToString(data["ehisPass"]));
                if (data.ContainsKey("token")) authToken = Convert.ToString(data["token"]);

                if (data.ContainsKey("smartcaUser")) txtSmartCaUser.Text = Convert.ToString(data["smartcaUser"]);
                if (data.ContainsKey("rememberSmartCa")) chkRememberSmartCa.Checked = Convert.ToBoolean(data["rememberSmartCa"]);
                if (chkRememberSmartCa.Checked && data.ContainsKey("smartcaPass")) txtSmartCaPass.Text = DecodeSecret(Convert.ToString(data["smartcaPass"]));

                if (data.ContainsKey("bhxhDomain"))
                {
                    string dom = Convert.ToString(data["bhxhDomain"]);
                    int idx = cboBhxhDomain.Items.IndexOf(dom);
                    if (idx >= 0) cboBhxhDomain.SelectedIndex = idx;
                }
                if (data.ContainsKey("bhxhEndpoint"))
                {
                    string ep = Convert.ToString(data["bhxhEndpoint"]);
                    int idx = cboBhxhEndpoint.Items.IndexOf(ep);
                    if (idx >= 0) cboBhxhEndpoint.SelectedIndex = idx;
                }
                if (data.ContainsKey("bhxhUser")) txtBhxhUser.Text = Convert.ToString(data["bhxhUser"]);
                if (data.ContainsKey("rememberBhxh")) chkRememberBhxh.Checked = Convert.ToBoolean(data["rememberBhxh"]);
                if (chkRememberBhxh.Checked && data.ContainsKey("bhxhPass")) txtBhxhPass.Text = DecodeSecret(Convert.ToString(data["bhxhPass"]));
                if (data.ContainsKey("bhxhMaTinh")) txtBhxhMaTinh.Text = Convert.ToString(data["bhxhMaTinh"]);
                if (data.ContainsKey("bhxhMaCSKCB")) txtBhxhMaCSKCB.Text = Convert.ToString(data["bhxhMaCSKCB"]);
                if (data.ContainsKey("bhxhLoaiHoSo")) txtBhxhLoaiHoSo.Text = Convert.ToString(data["bhxhLoaiHoSo"]);

                UpdateAuthUI();
            }
            catch { }
        }

        private void SaveConfig()
        {
            try
            {
                Directory.CreateDirectory(configDir);
                var obj = new Dictionary<string, object>
                {
                    { "baseUrl", txtBaseUrl.Text.Trim().TrimEnd('/') },
                    { "userName", txtUser.Text.Trim() },
                    { "rememberEhis", chkRememberEhis.Checked },
                    { "ehisPass", chkRememberEhis.Checked ? EncodeSecret(txtPass.Text) : "" },
                    { "token", authToken },
                    { "smartcaUser", txtSmartCaUser.Text.Trim() },
                    { "rememberSmartCa", chkRememberSmartCa.Checked },
                    { "smartcaPass", chkRememberSmartCa.Checked ? EncodeSecret(txtSmartCaPass.Text) : "" },
                    { "bhxhDomain", Convert.ToString(cboBhxhDomain.SelectedItem ?? "") },
                    { "bhxhEndpoint", Convert.ToString(cboBhxhEndpoint.SelectedItem ?? "") },
                    { "bhxhUser", txtBhxhUser.Text.Trim() },
                    { "rememberBhxh", chkRememberBhxh.Checked },
                    { "bhxhPass", chkRememberBhxh.Checked ? EncodeSecret(txtBhxhPass.Text) : "" },
                    { "bhxhMaTinh", txtBhxhMaTinh.Text.Trim() },
                    { "bhxhMaCSKCB", txtBhxhMaCSKCB.Text.Trim() },
                    { "bhxhLoaiHoSo", txtBhxhLoaiHoSo.Text.Trim() }
                };
                File.WriteAllText(ConfigPath, json.Serialize(obj), Encoding.UTF8);
            }
            catch { }
        }

        private void UpdateAuthUI()
        {
            bool loggedIn = !string.IsNullOrEmpty(authToken);
            btnLogout.Visible = loggedIn;
            lblAuthStatus.Text = loggedIn
                ? "Đã đăng nhập: " + (string.IsNullOrEmpty(txtUser.Text) ? "Ehis" : txtUser.Text)
                : "Chưa đăng nhập";
            lblAuthStatus.ForeColor = loggedIn ? Color.FromArgb(5, 150, 105) : Color.FromArgb(100, 116, 139);
        }

        private async Task LoginAsync()
        {
            string baseUrl = txtBaseUrl.Text.Trim().TrimEnd('/');
            string user = txtUser.Text.Trim();
            string pass = txtPass.Text;
            if (string.IsNullOrEmpty(user) || string.IsNullOrEmpty(pass))
            {
                MessageBox.Show("Vui lòng nhập tài khoản và mật khẩu.", "Thông báo", MessageBoxButtons.OK, MessageBoxIcon.Warning);
                return;
            }
            btnLogin.Enabled = false;
            try
            {
                var payload = json.Serialize(new Dictionary<string, string> { { "userName", user }, { "password", pass } });
                var content = new StringContent(payload, Encoding.UTF8, "application/json");
                var resp = await http.PostAsync(baseUrl + "/api/api/auth", content);
                string body = await resp.Content.ReadAsStringAsync();
                if (!resp.IsSuccessStatusCode)
                {
                    MessageBox.Show("Đăng nhập thất bại: HTTP " + (int)resp.StatusCode + "\n" + body, "Lỗi", MessageBoxButtons.OK, MessageBoxIcon.Error);
                    return;
                }
                var data = json.Deserialize<Dictionary<string, object>>(body);
                if (data == null || !data.ContainsKey("token") || string.IsNullOrEmpty(Convert.ToString(data["token"])))
                {
                    MessageBox.Show("Không nhận được token từ máy chủ.", "Lỗi", MessageBoxButtons.OK, MessageBoxIcon.Error);
                    return;
                }
                authToken = Convert.ToString(data["token"]);
                SaveConfig();
                UpdateAuthUI();
                await FetchPatientsAsync();
            }
            catch (Exception ex)
            {
                MessageBox.Show("Lỗi kết nối: " + ex.Message, "Lỗi", MessageBoxButtons.OK, MessageBoxIcon.Error);
            }
            finally
            {
                btnLogin.Enabled = true;
            }
        }

        private void Logout()
        {
            authToken = "";
            SaveConfig();
            UpdateAuthUI();
            allPatients.Clear();
            ApplyPatientFilter();
        }

        private async Task FetchPatientsAsync()
        {
            if (string.IsNullOrEmpty(authToken))
            {
                MessageBox.Show("Vui lòng đăng nhập trước.", "Thông báo", MessageBoxButtons.OK, MessageBoxIcon.Information);
                return;
            }
            btnFetchList.Enabled = false;
            lblTtStatus.Text = "Đang tải danh sách...";
            try
            {
                string baseUrl = txtBaseUrl.Text.Trim().TrimEnd('/');
                string tu = dtpTuNgay.Value.ToString("yyyy-MM-dd");
                string den = dtpDenNgay.Value.ToString("yyyy-MM-dd");
                var queries = new List<KeyValuePair<int, string>>
                {
                    new KeyValuePair<int, string>(3, string.Format("{0}/api/api/ThanhToanRaVien?tuNgay={1}&denNgay={2}", baseUrl, tu, den)),
                    new KeyValuePair<int, string>(1, string.Format("{0}/api/api/XuatVien?tuNgay={1}&denNgay={2}&loaiBA=1", baseUrl, tu, den)),
                    new KeyValuePair<int, string>(2, string.Format("{0}/api/api/XuatVien?tuNgay={1}&denNgay={2}&loaiBA=2", baseUrl, tu, den))
                };

                allPatients.Clear();
                foreach (var q in queries)
                {
                    var req = new HttpRequestMessage(HttpMethod.Get, q.Value);
                    req.Headers.Authorization = new AuthenticationHeaderValue("Bearer", authToken);
                    var resp = await http.SendAsync(req);
                    string body = await resp.Content.ReadAsStringAsync();
                    if (!resp.IsSuccessStatusCode)
                    {
                        lblTtStatus.Text = "Lỗi HTTP " + (int)resp.StatusCode;
                        return;
                    }
                    var list = json.Deserialize<List<Dictionary<string, object>>>(body) ?? new List<Dictionary<string, object>>();
                    string loaiLabel = q.Key == 1 ? "Nội trú" : (q.Key == 2 ? "Ngoại trú" : "Khám bệnh");
                    foreach (var row in list)
                    {
                        allPatients.Add(new PatientRow
                        {
                            MaBN = GetStr(row, "maBN"),
                            HoTen = GetStr(row, "hoTen"),
                            NamSinh = GetStr(row, "namSinh"),
                            MaQL = GetStr(row, "maQL"),
                            NgayVao = GetStr(row, "ngayVao"),
                            NgayRa = GetStr(row, "ngayRa"),
                            TongChi = GetStr(row, "tongChiPhi"),
                            DoiTuongText = FirstNonEmpty(GetStr(row, "tenDoiTuong"), GetStr(row, "doiTuongTen"), GetStr(row, "ten_doi_tuong"), GetStr(row, "loaiDoiTuong"), GetStr(row, "doiTuong")),
                            DoiTuongCode = FirstNonEmpty(GetStr(row, "doiTuongId"), GetStr(row, "idDoiTuong"), GetStr(row, "doiTuongKham")),
                            MaThe = FirstNonEmpty(GetStr(row, "maThe"), GetStr(row, "soThe"), GetStr(row, "maTheBHYT"), GetStr(row, "theBHYT")),
                            Bhtt = FirstNonEmpty(GetStr(row, "bhtt"), GetStr(row, "tienBHYT")),
                            LoaiBA = q.Key,
                            LoaiText = loaiLabel
                        });
                    }
                }
                ApplyPatientFilter();
                lblTtStatus.Text = "Tìm thấy " + filteredPatients.Count + "/" + allPatients.Count + " hồ sơ.";
            }
            catch (Exception ex)
            {
                lblTtStatus.Text = "Lỗi: " + ex.Message;
            }
            finally
            {
                btnFetchList.Enabled = true;
            }
        }

        private void ApplyPatientFilter()
        {
            string q = (txtSearch.Text ?? "").Trim().ToLowerInvariant();
            int st = cboStatus.SelectedIndex; // 0=Da thanh toan, 1=Dang cho, 2=Tat ca
            filteredPatients.Clear();
            foreach (var p in allPatients)
            {
                bool matchText = string.IsNullOrEmpty(q) ||
                    p.HoTen.ToLowerInvariant().Contains(q) ||
                    p.MaBN.ToLowerInvariant().Contains(q) ||
                    p.MaQL.ToLowerInvariant().Contains(q);
                bool hasPaid = !string.IsNullOrEmpty(p.NgayRa);
                bool matchSt = st == 0 ? hasPaid : (st == 1 ? !hasPaid : true);
                bool matchBhyt = !chkOnlyBhyt.Checked || IsBhytPatient(p);
                if (matchText && matchSt && matchBhyt) filteredPatients.Add(p);
            }

            dgvPatients.Rows.Clear();
            for (int i = 0; i < filteredPatients.Count; i++)
            {
                var p = filteredPatients[i];
                dgvPatients.Rows.Add(i + 1, p.MaBN, p.HoTen, p.LoaiText ?? "Khám bệnh", p.NamSinh, p.MaQL, FormatDate(p.NgayVao), FormatDate(p.NgayRa), p.TongChi);
            }
        }

        private async Task<string> FetchPatientXmlAsync(PatientRow p)
        {
            string baseUrl = txtBaseUrl.Text.Trim().TrimEnd('/');
            string ngayRa = string.IsNullOrEmpty(p.NgayRa) ? p.NgayVao : p.NgayRa;
            int loai = p.LoaiBA > 0 ? p.LoaiBA : 3;
            string url = string.Format(
                "{0}/api/api/xml3176/xemxml130?maQL={1}&ngayVao={2}&ngayRa={3}&loai={4}",
                baseUrl,
                Uri.EscapeDataString(p.MaQL),
                Uri.EscapeDataString(p.NgayVao),
                Uri.EscapeDataString(ngayRa),
                loai);
            var req = new HttpRequestMessage(HttpMethod.Get, url);
            req.Headers.Authorization = new AuthenticationHeaderValue("Bearer", authToken);
            var resp = await http.SendAsync(req);
            resp.EnsureSuccessStatusCode();
            string xml = await resp.Content.ReadAsStringAsync();
            if (chkFixChukyOnDownload.Checked)
            {
                xml = MoveSignatureToChukydonvi(xml).Content;
            }
            return xml;
        }

        private async Task DownloadSinglePatientAsync(PatientRow p)
        {
            if (string.IsNullOrEmpty(authToken)) return;
            try
            {
                string xml = await FetchPatientXmlAsync(p);
                using (var sfd = new SaveFileDialog())
                {
                    sfd.Filter = "XML files (*.xml)|*.xml";
                    sfd.FileName = BuildSafeFileName(p);
                    if (sfd.ShowDialog() == DialogResult.OK)
                    {
                        File.WriteAllText(sfd.FileName, xml, new UTF8Encoding(false));
                        lblTtStatus.Text = "Đã lưu: " + Path.GetFileName(sfd.FileName);
                    }
                }
            }
            catch (Exception ex)
            {
                MessageBox.Show("Lỗi tải XML: " + ex.Message, "Lỗi", MessageBoxButtons.OK, MessageBoxIcon.Error);
            }
        }

        private async Task BatchDownloadPatientsAsync()
        {
            if (string.IsNullOrEmpty(authToken))
            {
                MessageBox.Show("Vui lòng đăng nhập trước.", "Thông báo", MessageBoxButtons.OK, MessageBoxIcon.Information);
                return;
            }
            var paid = new List<PatientRow>();
            foreach (var p in filteredPatients)
            {
                if (!string.IsNullOrEmpty(p.NgayRa)) paid.Add(p);
            }
            if (paid.Count == 0)
            {
                MessageBox.Show("Không có hồ sơ đã thanh toán nào.", "Thông báo", MessageBoxButtons.OK, MessageBoxIcon.Information);
                return;
            }

            using (var fbd = new FolderBrowserDialog())
            {
                fbd.Description = "Chọn thư mục lưu hàng loạt file XML";
                if (fbd.ShowDialog() != DialogResult.OK) return;
                string folder = fbd.SelectedPath;

                btnBatchDownload.Enabled = false;
                int ok = 0;
                int skippedNonBhyt = 0;
                for (int i = 0; i < paid.Count; i++)
                {
                    lblTtStatus.Text = string.Format("Đang tải {0}/{1}...", i + 1, paid.Count);
                    try
                    {
                        string xml = await FetchPatientXmlAsync(paid[i]);
                        if (chkOnlyBhyt.Checked && !HasXmlBhytCard(xml))
                        {
                            skippedNonBhyt++;
                            continue;
                        }
                        string outPath = Path.Combine(folder, BuildSafeFileName(paid[i]));
                        File.WriteAllText(outPath, xml, new UTF8Encoding(false));
                        ok++;
                    }
                    catch { }
                }
                btnBatchDownload.Enabled = true;
                string skipNote = skippedNonBhyt > 0 ? string.Format(" (Bỏ qua {0} HS không phải BHYT)", skippedNonBhyt) : "";
                lblTtStatus.Text = string.Format("Đã lưu {0}/{1} file XML.{2}", ok, paid.Count, skipNote);
                MessageBox.Show(string.Format("Đã tải và lưu {0}/{1} file XML vào:\n{2}{3}", ok, paid.Count, folder, skipNote), "Hoàn tất", MessageBoxButtons.OK, MessageBoxIcon.Information);
            }
        }

        private void PickXmlFiles()
        {
            using (var ofd = new OpenFileDialog())
            {
                ofd.Title = "Chọn nhiều file XML để sửa CHUKYDONVI";
                ofd.Filter = "XML files (*.xml)|*.xml|All files (*.*)|*.*";
                ofd.Multiselect = true;
                if (ofd.ShowDialog() != DialogResult.OK) return;

                foreach (string filePath in ofd.FileNames)
                {
                    bool exists = false;
                    foreach (var it in fixItems)
                    {
                        if (string.Equals(it.FullPath, filePath, StringComparison.OrdinalIgnoreCase)) { exists = true; break; }
                    }
                    if (!exists)
                    {
                        fixItems.Add(new FixFileItem
                        {
                            Name = Path.GetFileName(filePath),
                            FullPath = filePath,
                            Status = "Chờ sửa",
                            Message = "Sẵn sàng ghi đè trực tiếp"
                        });
                    }
                }
                RefreshFixGrid();
                lblFixSummary.Text = "Đã chọn " + fixItems.Count + " file.";
            }
        }

        private void FixSelectedFilesInPlace()
        {
            if (fixItems.Count == 0)
            {
                MessageBox.Show("Vui lòng chọn ít nhất 1 file XML.", "Thông báo", MessageBoxButtons.OK, MessageBoxIcon.Information);
                return;
            }

            int fixedCount = 0;
            int skippedCount = 0;
            int errorCount = 0;

            foreach (var item in fixItems)
            {
                try
                {
                    string raw = File.ReadAllText(item.FullPath, Encoding.UTF8);
                    FixResult res = MoveSignatureToChukydonvi(raw);
                    if (res.Changed)
                    {
                        File.WriteAllText(item.FullPath, res.Content, new UTF8Encoding(false));
                        item.Status = "Đã sửa";
                        item.Message = res.Message;
                        fixedCount++;
                    }
                    else
                    {
                        item.Status = res.Status == "error" ? "Lỗi" : "Bỏ qua";
                        item.Message = res.Message;
                        if (res.Status == "error") errorCount++;
                        else skippedCount++;
                    }
                }
                catch (Exception ex)
                {
                    item.Status = "Lỗi";
                    item.Message = ex.Message;
                    errorCount++;
                }
            }

            RefreshFixGrid();
            string msg = string.Format("Đã sửa trực tiếp {0}/{1} file XML! (Bỏ qua: {2}, Lỗi: {3})", fixedCount, fixItems.Count, skippedCount, errorCount);
            lblFixSummary.Text = msg;
            MessageBox.Show(msg, "Hoàn tất sửa CHUKYDONVI", MessageBoxButtons.OK, MessageBoxIcon.Information);
        }

        private void RefreshFixGrid()
        {
            dgvFixFiles.Rows.Clear();
            foreach (var item in fixItems)
            {
                dgvFixFiles.Rows.Add(item.Name, item.Status, item.Message, item.FullPath);
            }
        }

        private static string NormalizeSignatureStructure(string sigXml)
        {
            string s = Regex.Replace(sigXml, @"(<(?:[a-zA-Z0-9_-]+:)?Signature\b[^>]*?)\s+Id=""[^""]*""", "$1");
            s = Regex.Replace(s, @"(<(?:[a-zA-Z0-9_-]+:)?SignatureProperties\b[^>]*?)\s+xmlns=""""", "$1");
            s = Regex.Replace(s, @"(<(?:[a-zA-Z0-9_-]+:)?SignatureProperty\b[^>]*?)\s+Target=""[^""]*""", "$1");
            return s;
        }

        private static FixResult MoveSignatureToChukydonvi(string xmlContent)
        {
            if (string.IsNullOrEmpty(xmlContent))
            {
                return new FixResult { Changed = false, Status = "error", Message = "File XML rỗng.", Content = xmlContent };
            }

            string cleaned = Regex.Replace(xmlContent, @"<HOSO\b[^>]*\/>\s*", "");
            bool removedNil = cleaned != xmlContent;

            var sigRegex = new Regex(@"<((?:[a-zA-Z0-9_-]+:)?)Signature\b[^>]*>[\s\S]*?<\/\1Signature>");
            var chukySelfClosingRegex = new Regex(@"<CHUKYDONVI\b([^>]*)\/>");
            var chukyPairedRegex = new Regex(@"<CHUKYDONVI\b([^>]*)>([\s\S]*?)<\/CHUKYDONVI>");

            var pairedMatch = chukyPairedRegex.Match(cleaned);
            if (pairedMatch.Success && sigRegex.IsMatch(pairedMatch.Groups[2].Value))
            {
                string existingSig = sigRegex.Match(pairedMatch.Groups[2].Value).Value;
                string normalized = NormalizeSignatureStructure(existingSig);
                if (normalized != existingSig || removedNil)
                {
                    return new FixResult
                    {
                        Changed = true,
                        Status = "ok",
                        Message = removedNil ? "Đã loại bỏ <HOSO nil/> và chuẩn hóa <Signature>." : "Đã chuẩn hóa <Signature> trong <CHUKYDONVI>.",
                        Content = cleaned.Replace(existingSig, normalized)
                    };
                }
                return new FixResult
                {
                    Changed = false,
                    Status = "skip",
                    Message = "Thẻ <Signature> đã nằm trong <CHUKYDONVI> và đúng chuẩn.",
                    Content = cleaned
                };
            }

            var sigMatch = sigRegex.Match(cleaned);
            if (!sigMatch.Success)
            {
                if (removedNil)
                {
                    return new FixResult { Changed = true, Status = "ok", Message = "Đã loại bỏ thẻ <HOSO nil/>.", Content = cleaned };
                }
                return new FixResult { Changed = false, Status = "skip", Message = "Không tìm thấy thẻ <Signature>.", Content = cleaned };
            }

            string signatureXml = NormalizeSignatureStructure(sigMatch.Value);
            string updated = cleaned.Substring(0, sigMatch.Index) + cleaned.Substring(sigMatch.Index + sigMatch.Length);

            if (chukySelfClosingRegex.IsMatch(updated))
            {
                updated = chukySelfClosingRegex.Replace(updated, m =>
                {
                    string attrs = m.Groups[1].Value.TrimEnd();
                    return "<CHUKYDONVI" + attrs + ">" + signatureXml + "</CHUKYDONVI>";
                }, 1);
            }
            else if (chukyPairedRegex.IsMatch(updated))
            {
                updated = chukyPairedRegex.Replace(updated, m =>
                {
                    return "<CHUKYDONVI" + m.Groups[1].Value + ">" + m.Groups[2].Value.Trim() + signatureXml + "</CHUKYDONVI>";
                }, 1);
            }
            else if (Regex.IsMatch(updated, @"<\/GIAMDINHHS>", RegexOptions.IgnoreCase))
            {
                updated = Regex.Replace(updated, @"<\/GIAMDINHHS>", m => "<CHUKYDONVI>" + signatureXml + "</CHUKYDONVI>" + m.Value, RegexOptions.IgnoreCase);
            }
            else
            {
                return new FixResult { Changed = false, Status = "error", Message = "Không tìm thấy thẻ <CHUKYDONVI> hoặc </GIAMDINHHS>.", Content = cleaned };
            }

            return new FixResult
            {
                Changed = true,
                Status = "ok",
                Message = "Đã chuyển <Signature> vào <CHUKYDONVI>.",
                Content = updated
            };
        }

        private static string FirstNonEmpty(params string[] vals)
        {
            foreach (var v in vals)
            {
                if (!string.IsNullOrEmpty(v)) return v;
            }
            return "";
        }

        private static bool IsBhytPatient(PatientRow p)
        {
            string dt = (p.DoiTuongText ?? "").Trim().ToLowerInvariant();
            if (!string.IsNullOrEmpty(dt))
            {
                int code;
                if (int.TryParse(dt, out code)) return code == 1;
                if (dt.Contains("miễn") || dt.Contains("mien") || dt.Contains("thu phí") || dt.Contains("viện phí") || dt.Contains("dịch vụ")) return false;
                if (dt.Contains("bhyt") || dt.Contains("bảo hiểm")) return true;
            }
            if (!string.IsNullOrEmpty(p.DoiTuongCode))
            {
                int code;
                if (int.TryParse(p.DoiTuongCode, out code)) return code == 1;
            }
            if (!string.IsNullOrEmpty(p.MaThe)) return p.MaThe.Trim().Length > 0;
            if (!string.IsNullOrEmpty(p.Bhtt))
            {
                double b;
                if (double.TryParse(p.Bhtt, out b)) return b > 0;
            }
            return true;
        }

        private static bool HasXmlBhytCard(string xmlText)
        {
            if (string.IsNullOrEmpty(xmlText)) return true;
            try
            {
                var direct = Regex.Match(xmlText, @"<MA_THE\b[^>]*>([\s\S]*?)<\/MA_THE>", RegexOptions.IgnoreCase);
                if (direct.Success) return direct.Groups[1].Value.Trim().Length > 0;
                if (Regex.IsMatch(xmlText, @"<MA_THE\b[^>]*\/>", RegexOptions.IgnoreCase)) return false;

                var mFile = Regex.Match(xmlText, @"<FILEHOSO>[\s\S]*?<LOAIHOSO>\s*XML1\s*<\/LOAIHOSO>[\s\S]*?<NOIDUNGFILE>([\s\S]*?)<\/NOIDUNGFILE>[\s\S]*?<\/FILEHOSO>", RegexOptions.IgnoreCase);
                if (mFile.Success)
                {
                    string b64 = Regex.Replace(mFile.Groups[1].Value, @"\s+", "");
                    if (!string.IsNullOrEmpty(b64))
                    {
                        string decoded = Encoding.UTF8.GetString(Convert.FromBase64String(b64));
                        var maThe = Regex.Match(decoded, @"<MA_THE\b[^>]*>([\s\S]*?)<\/MA_THE>", RegexOptions.IgnoreCase);
                        if (maThe.Success) return maThe.Groups[1].Value.Trim().Length > 0;
                        if (Regex.IsMatch(decoded, @"<MA_THE\b[^>]*\/>", RegexOptions.IgnoreCase)) return false;
                    }
                }
            }
            catch { }
            return true;
        }

        private static string GetStr(Dictionary<string, object> d, string key)
        {
            if (d == null || !d.ContainsKey(key) || d[key] == null) return "";
            return Convert.ToString(d[key]);
        }

        private static string FormatDate(string val)
        {
            if (string.IsNullOrEmpty(val)) return "-";
            return val.Replace("T", " ").Length >= 16 ? val.Replace("T", " ").Substring(0, 16) : val;
        }

        private static string BuildSafeFileName(PatientRow p)
        {
            string safeName = Regex.Replace(p.HoTen ?? "", @"[\\/:*?""<>|]", "").Trim();
            string id = string.IsNullOrEmpty(p.MaBN) ? p.MaQL : p.MaBN;
            return id + "_" + (string.IsNullOrEmpty(safeName) ? "hoso" : safeName) + ".xml";
        }

        private void SaveSmartCaCookies(HttpResponseMessage res, string host)
        {
            IEnumerable<string> vals;
            if (!res.Headers.TryGetValues("Set-Cookie", out vals)) return;
            if (!smartcaJar.ContainsKey(host)) smartcaJar[host] = new Dictionary<string, string>();
            foreach (var c in vals)
            {
                var kv = c.Split(';')[0];
                int idx = kv.IndexOf('=');
                if (idx > 0) smartcaJar[host][kv.Substring(0, idx).Trim()] = kv.Substring(idx + 1).Trim();
            }
        }

        private string GetSmartCaCookieHeader(string host)
        {
            if (!smartcaJar.ContainsKey(host)) return "";
            var list = new List<string>();
            foreach (var kv in smartcaJar[host]) list.Add(kv.Key + "=" + kv.Value);
            return string.Join("; ", list);
        }

        private async Task<Tuple<string, HttpResponseMessage>> SmartCaSendAsync(
            HttpMethod method, string url, HttpContent body = null, Dictionary<string, string> headers = null)
        {
            string cur = url;
            for (int i = 0; i < 8; i++)
            {
                var u = new Uri(cur);
                var req = new HttpRequestMessage(i == 0 ? method : HttpMethod.Get, cur);
                if (i == 0 && body != null) req.Content = body;
                string ck = GetSmartCaCookieHeader(u.Host);
                if (!string.IsNullOrEmpty(ck)) req.Headers.TryAddWithoutValidation("Cookie", ck);
                if (i == 0 && headers != null)
                {
                    foreach (var h in headers) req.Headers.TryAddWithoutValidation(h.Key, h.Value);
                }
                var res = await smartcaHttp.SendAsync(req);
                SaveSmartCaCookies(res, u.Host);
                if ((int)res.StatusCode >= 300 && (int)res.StatusCode < 400 && res.Headers.Location != null)
                {
                    cur = res.Headers.Location.IsAbsoluteUri
                        ? res.Headers.Location.AbsoluteUri
                        : new Uri(u, res.Headers.Location).AbsoluteUri;
                    continue;
                }
                return Tuple.Create(cur, res);
            }
            throw new Exception("Quá nhiều lượt chuyển hướng khi kết nối SmartCA.");
        }

        private async Task LoginSmartCaAsync()
        {
            string user = txtSmartCaUser.Text.Trim();
            string pass = txtSmartCaPass.Text;
            if (string.IsNullOrEmpty(user) || string.IsNullOrEmpty(pass))
            {
                MessageBox.Show("Vui lòng nhập tài khoản và mật khẩu SmartCA.", "Thông báo", MessageBoxButtons.OK, MessageBoxIcon.Warning);
                return;
            }

            btnSmartCaLogin.Enabled = false;
            lblSmartCaStatus.Text = "Đang kết nối SmartCA...";
            lblSmartCaStatus.ForeColor = Color.FromArgb(37, 99, 235);
            try
            {
                smartcaJar = new Dictionary<string, Dictionary<string, string>>(StringComparer.OrdinalIgnoreCase);

                var r1 = await SmartCaSendAsync(HttpMethod.Get, "https://smartca.vnpt.vn/sig/signmultiple");
                string loginPageUrl = r1.Item1;
                string html1 = await r1.Item2.Content.ReadAsStringAsync();

                var mRet = Regex.Match(html1, @"id=""ReturnUrl""[^>]*value=""([^""]+)""");
                var mRvt = Regex.Match(html1, @"name=""__RequestVerificationToken""[^>]*value=""([^""]+)""");
                if (!mRet.Success || !mRvt.Success)
                {
                    lblSmartCaStatus.Text = "Không lấy được form đăng nhập SmartCA.";
                    lblSmartCaStatus.ForeColor = Color.Crimson;
                    return;
                }

                string returnUrl = WebUtility.HtmlDecode(mRet.Groups[1].Value);
                string rvt = mRvt.Groups[1].Value;
                string loginOrigin = new Uri(loginPageUrl).GetLeftPart(UriPartial.Authority);
                var loginForm = new FormUrlEncodedContent(new[]
                {
                    new KeyValuePair<string, string>("ReturnUrl", returnUrl),
                    new KeyValuePair<string, string>("Username", user),
                    new KeyValuePair<string, string>("Password", pass),
                    new KeyValuePair<string, string>("button", "login"),
                    new KeyValuePair<string, string>("__RequestVerificationToken", rvt)
                });

                var r2 = await SmartCaSendAsync(HttpMethod.Post, loginPageUrl, loginForm, new Dictionary<string, string>
                {
                    { "Origin", loginOrigin },
                    { "Referer", loginPageUrl }
                });
                string html2 = await r2.Item2.Content.ReadAsStringAsync();
                if (!html2.Contains("/signin-oidc"))
                {
                    lblSmartCaStatus.Text = "Sai tài khoản hoặc mật khẩu SmartCA.";
                    lblSmartCaStatus.ForeColor = Color.Crimson;
                    return;
                }

                var oidcPairs = new List<KeyValuePair<string, string>>();
                foreach (Match m in Regex.Matches(html2, @"name='([^']+)'[^>]*value='([^']*)'"))
                {
                    oidcPairs.Add(new KeyValuePair<string, string>(m.Groups[1].Value, WebUtility.HtmlDecode(m.Groups[2].Value)));
                }
                var r3 = await SmartCaSendAsync(HttpMethod.Post, "https://smartca.vnpt.vn/signin-oidc", new FormUrlEncodedContent(oidcPairs), new Dictionary<string, string>
                {
                    { "Origin", loginOrigin },
                    { "Referer", loginOrigin + "/" }
                });
                if ((int)r3.Item2.StatusCode >= 500)
                {
                    lblSmartCaStatus.Text = "Cổng SmartCA lỗi HTTP " + (int)r3.Item2.StatusCode + " khi xác thực.";
                    lblSmartCaStatus.ForeColor = Color.Crimson;
                    return;
                }

                var r4 = await SmartCaSendAsync(
                    HttpMethod.Post,
                    "https://smartca.vnpt.vn/sig/getCertificateList",
                    new StringContent("", Encoding.UTF8, "application/x-www-form-urlencoded"),
                    new Dictionary<string, string>
                    {
                        { "X-Requested-With", "XMLHttpRequest" },
                        { "Origin", "https://smartca.vnpt.vn" },
                        { "Referer", "https://smartca.vnpt.vn/sig/signmultiple" }
                    });
                string certBody = await r4.Item2.Content.ReadAsStringAsync();

                if (string.IsNullOrWhiteSpace(certBody) || !certBody.TrimStart().StartsWith("{"))
                {
                    string preview = (certBody ?? "").Trim();
                    if (preview.Length > 120) preview = preview.Substring(0, 120);
                    lblSmartCaStatus.Text = string.Format("SmartCA trả về HTTP {0} (không phải JSON): {1}", (int)r4.Item2.StatusCode, preview);
                    lblSmartCaStatus.ForeColor = Color.Crimson;
                    return;
                }

                var certJson = json.Deserialize<Dictionary<string, object>>(certBody);
                if (certJson == null || Convert.ToInt32(certJson["code"]) != 0)
                {
                    lblSmartCaStatus.Text = "Không lấy được danh sách chứng thư số.";
                    lblSmartCaStatus.ForeColor = Color.Crimson;
                    return;
                }

                var content = certJson["content"] as Dictionary<string, object>;
                var items = content != null ? content["items"] as System.Collections.ArrayList : null;
                smartCaCerts.Clear();
                cboSmartCaCerts.Items.Clear();

                DateTime now = DateTime.Now;
                if (items != null)
                {
                    foreach (Dictionary<string, object> cer in items)
                    {
                        int status = Convert.ToInt32(cer["status"]);
                        DateTime vf, vt;
                        if (status != 0 || !DateTime.TryParse(GetStr(cer, "validFrom"), out vf) || !DateTime.TryParse(GetStr(cer, "validTo"), out vt)) continue;
                        if (vf > now || vt < now) continue;

                        var dev = cer.ContainsKey("device") ? cer["device"] as Dictionary<string, object> : null;
                        var sc = new SmartCaCert
                        {
                            CredentialId = GetStr(cer, "id"),
                            SerialNumber = GetStr(cer, "serial"),
                            Subject = GetStr(cer, "subject"),
                            Issuer = GetStr(cer, "issuer"),
                            ValidTo = GetStr(cer, "validTo"),
                            DeviceName = dev != null ? GetStr(dev, "deviceName") : "-",
                            UsingTOTP = cer.ContainsKey("usingTOTP") && Convert.ToBoolean(cer["usingTOTP"]),
                            Totp = GetStr(cer, "totp")
                        };
                        smartCaCerts.Add(sc);
                        cboSmartCaCerts.Items.Add(string.Format("{0} | Serial: {1} ({2})", sc.Subject, sc.SerialNumber, sc.UsingTOTP ? "Eseal TOTP" : "App " + sc.DeviceName));
                    }
                }

                if (cboSmartCaCerts.Items.Count > 0) cboSmartCaCerts.SelectedIndex = 0;
                SaveConfig();
                btnSmartCaLogout.Visible = true;
                lblSmartCaStatus.Text = string.Format("Đã kết nối ({0} chứng thư số)", smartCaCerts.Count);
                lblSmartCaStatus.ForeColor = Color.FromArgb(5, 150, 105);
            }
            catch (Exception ex)
            {
                lblSmartCaStatus.Text = "Lỗi: " + ex.Message;
                lblSmartCaStatus.ForeColor = Color.Crimson;
            }
            finally
            {
                btnSmartCaLogin.Enabled = true;
            }
        }

        private void LogoutSmartCa()
        {
            smartCaCerts.Clear();
            cboSmartCaCerts.Items.Clear();
            btnSmartCaLogout.Visible = false;
            lblSmartCaStatus.Text = "Chưa đăng nhập SmartCA";
            lblSmartCaStatus.ForeColor = Color.FromArgb(100, 116, 139);
        }

        private void PickSmartCaFiles()
        {
            using (var ofd = new OpenFileDialog())
            {
                ofd.Title = "Chọn nhiều file XML để ký số SmartCA";
                ofd.Filter = "XML files (*.xml)|*.xml|All files (*.*)|*.*";
                ofd.Multiselect = true;
                if (ofd.ShowDialog() != DialogResult.OK) return;

                foreach (string filePath in ofd.FileNames)
                {
                    bool exists = false;
                    foreach (var it in smartCaItems)
                    {
                        if (string.Equals(it.FullPath, filePath, StringComparison.OrdinalIgnoreCase)) { exists = true; break; }
                    }
                    if (!exists)
                    {
                        smartCaItems.Add(new FixFileItem
                        {
                            Name = Path.GetFileName(filePath),
                            FullPath = filePath,
                            Status = "Chờ ký",
                            Message = "Sẵn sàng gửi ký số SmartCA"
                        });
                    }
                }
                RefreshSmartCaGrid();
                lblSmartCaSignStatus.Text = "Đã chọn " + smartCaItems.Count + " file.";
            }
        }

        private void RefreshSmartCaGrid()
        {
            dgvSmartCaFiles.Rows.Clear();
            for (int i = 0; i < smartCaItems.Count; i++)
            {
                var item = smartCaItems[i];
                dgvSmartCaFiles.Rows.Add(i + 1, item.Name, item.Status, item.Message, item.FullPath);
            }
        }

        private async Task SignSmartCaFilesAsync()
        {
            if (smartCaCerts.Count == 0 || cboSmartCaCerts.SelectedIndex < 0)
            {
                MessageBox.Show("Vui lòng đăng nhập SmartCA và chọn chứng thư số.", "Thông báo", MessageBoxButtons.OK, MessageBoxIcon.Warning);
                return;
            }
            if (smartCaItems.Count == 0)
            {
                MessageBox.Show("Vui lòng chọn ít nhất 1 file XML cần ký.", "Thông báo", MessageBoxButtons.OK, MessageBoxIcon.Warning);
                return;
            }

            string targetFolder = "";
            if (!chkSmartCaOverwrite.Checked)
            {
                using (var fbd = new FolderBrowserDialog())
                {
                    fbd.Description = "Chọn thư mục lưu file XML đã ký";
                    if (fbd.ShowDialog() != DialogResult.OK) return;
                    targetFolder = fbd.SelectedPath;
                }
            }

            SmartCaCert cert = smartCaCerts[cboSmartCaCerts.SelectedIndex];
            btnSmartCaSign.Enabled = false;
            lblSmartCaSignStatus.Text = cert.UsingTOTP ? "Đang ký số Eseal..." : "Đang gửi ký số SmartCA (vui lòng xác nhận trên điện thoại)...";

            try
            {
                var cnMatch = Regex.Match(cert.Subject ?? "", @"CN=([^,]+)", RegexOptions.IgnoreCase);
                string signerLabel = "Ký bởi: " + (cnMatch.Success ? cnMatch.Groups[1].Value.Trim() : cert.Subject);

                using (var form = new MultipartFormDataContent())
                {
                    foreach (var item in smartCaItems)
                    {
                        byte[] bytes = File.ReadAllBytes(item.FullPath);
                        var fileContent = new ByteArrayContent(bytes);
                        fileContent.Headers.ContentType = MediaTypeHeaderValue.Parse("text/xml");
                        form.Add(fileContent, "files", item.Name);
                        form.Add(new StringContent("undefined"), "lstoptions");
                        form.Add(new StringContent(cert.CredentialId), "credentialId");
                        form.Add(new StringContent(signerLabel), "subjectDN");
                        form.Add(new StringContent(cert.Totp ?? ""), "totp");
                    }

                    string endpoint = cert.UsingTOTP
                        ? "https://smartca.vnpt.vn/sig/signWithESeal"
                        : "https://smartca.vnpt.vn/sig/signmutiple";

                    var signRes = await SmartCaSendAsync(HttpMethod.Post, endpoint, form, new Dictionary<string, string>
                    {
                        { "X-Requested-With", "XMLHttpRequest" },
                        { "Origin", "https://smartca.vnpt.vn" },
                        { "Referer", "https://smartca.vnpt.vn/sig/signmultiple" }
                    });
                    var resp = signRes.Item2;
                    string body = await resp.Content.ReadAsStringAsync();
                    if (string.IsNullOrWhiteSpace(body) || !body.TrimStart().StartsWith("{"))
                    {
                        MessageBox.Show(string.Format("SmartCA trả về HTTP {0} (không phải JSON).", (int)resp.StatusCode), "Lỗi", MessageBoxButtons.OK, MessageBoxIcon.Error);
                        lblSmartCaSignStatus.Text = "Lỗi HTTP " + (int)resp.StatusCode;
                        return;
                    }
                    var resObj = json.Deserialize<Dictionary<string, object>>(body);
                    string code = GetStr(resObj, "code");
                    bool ok = cert.UsingTOTP
                        ? code == "signer_esseal_success"
                        : (code == "0" || code == "SUCCESS" || code == "WAITING_TO_PACK_SIGNED_DOC");

                    if (!ok)
                    {
                        string errMsg = GetStr(resObj, "msg");
                        if (string.IsNullOrEmpty(errMsg)) errMsg = GetStr(resObj, "message");
                        MessageBox.Show("Ký số thất bại: " + (string.IsNullOrEmpty(errMsg) ? code : errMsg), "Lỗi", MessageBoxButtons.OK, MessageBoxIcon.Error);
                        lblSmartCaSignStatus.Text = "Ký thất bại (" + code + ")";
                        return;
                    }

                    var rawList = resObj.ContainsKey("content") && resObj["content"] is System.Collections.ArrayList
                        ? (System.Collections.ArrayList)resObj["content"]
                        : (resObj.ContainsKey("transactions") ? resObj["transactions"] as System.Collections.ArrayList : null);

                    int okCount = 0;
                    if (rawList != null)
                    {
                        foreach (Dictionary<string, object> sf in rawList)
                        {
                            string fn = GetStr(sf, "fileName");
                            string signedB64 = GetStr(sf, "signedData");
                            FixFileItem target = null;
                            foreach (var it in smartCaItems)
                            {
                                if (string.Equals(it.Name, fn, StringComparison.OrdinalIgnoreCase)) { target = it; break; }
                            }
                            if (!string.IsNullOrEmpty(signedB64))
                            {
                                string signedXml = Encoding.UTF8.GetString(Convert.FromBase64String(signedB64));
                                if (chkSmartCaFixChuky.Checked)
                                {
                                    signedXml = MoveSignatureToChukydonvi(signedXml).Content;
                                }
                                string outPath = chkSmartCaOverwrite.Checked || string.IsNullOrEmpty(targetFolder)
                                    ? (target != null ? target.FullPath : Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.Desktop), fn))
                                    : Path.Combine(targetFolder, fn);
                                File.WriteAllText(outPath, signedXml, new UTF8Encoding(false));
                                if (target != null)
                                {
                                    target.Status = "Đã ký";
                                    target.Message = chkSmartCaOverwrite.Checked ? "Đã ký & ghi đè trực tiếp" : "Đã ký & lưu vào " + targetFolder;
                                }
                                okCount++;
                            }
                            else if (target != null)
                            {
                                target.Status = "Lỗi";
                                target.Message = "Code: " + GetStr(sf, "code");
                            }
                        }
                    }

                    RefreshSmartCaGrid();
                    string doneMsg = string.Format("Đã ký số thành công {0}/{1} file XML!", okCount, smartCaItems.Count);
                    lblSmartCaSignStatus.Text = doneMsg;
                    MessageBox.Show(doneMsg, "Hoàn tất ký số SmartCA", MessageBoxButtons.OK, MessageBoxIcon.Information);
                }
            }
            catch (Exception ex)
            {
                MessageBox.Show("Lỗi khi ký số SmartCA: " + ex.Message, "Lỗi", MessageBoxButtons.OK, MessageBoxIcon.Error);
                lblSmartCaSignStatus.Text = "Lỗi: " + ex.Message;
            }
            finally
            {
                btnSmartCaSign.Enabled = true;
            }
        }

        private static string ComputeMd5Upper(string input)
        {
            using (var md5 = MD5.Create())
            {
                byte[] hash = md5.ComputeHash(Encoding.UTF8.GetBytes(input ?? ""));
                var sb = new StringBuilder(hash.Length * 2);
                foreach (byte b in hash) sb.Append(b.ToString("X2"));
                return sb.ToString();
            }
        }

        private async Task LoginBhxhAsync()
        {
            string domain = Convert.ToString(cboBhxhDomain.SelectedItem ?? "https://egw.baohiemxahoi.gov.vn/api").TrimEnd('/');
            string user = txtBhxhUser.Text.Trim();
            string pass = txtBhxhPass.Text;
            if (string.IsNullOrEmpty(user) || string.IsNullOrEmpty(pass))
            {
                MessageBox.Show("Vui lòng nhập tài khoản và mật khẩu cổng BHXH.", "Thông báo", MessageBoxButtons.OK, MessageBoxIcon.Warning);
                return;
            }

            btnBhxhLogin.Enabled = false;
            lblBhxhAuthStatus.Text = "Đang lấy token BHXH...";
            lblBhxhAuthStatus.ForeColor = Color.FromArgb(37, 99, 235);
            try
            {
                string pwHash = ComputeMd5Upper(pass);
                string payload = json.Serialize(new Dictionary<string, string> { { "username", user }, { "password", pwHash } });
                var resp = await http.PostAsync(domain + "/token/take", new StringContent(payload, Encoding.UTF8, "application/json"));
                string body = await resp.Content.ReadAsStringAsync();
                if (string.IsNullOrWhiteSpace(body) || !body.TrimStart().StartsWith("{"))
                {
                    lblBhxhAuthStatus.Text = "Cổng BHXH trả về HTTP " + (int)resp.StatusCode;
                    lblBhxhAuthStatus.ForeColor = Color.Crimson;
                    return;
                }
                var data = json.Deserialize<Dictionary<string, object>>(body);
                string mkq = GetStr(data, "maKetQua");
                var apiKey = data.ContainsKey("APIKey") ? data["APIKey"] as Dictionary<string, object> : null;
                if (mkq != "200" || apiKey == null)
                {
                    string err = GetStr(data, "thongDiep");
                    lblBhxhAuthStatus.Text = "Đăng nhập thất bại (" + mkq + "): " + err;
                    lblBhxhAuthStatus.ForeColor = Color.Crimson;
                    MessageBox.Show("Đăng nhập BHXH thất bại (Mã " + mkq + "):\n" + err, "Lỗi", MessageBoxButtons.OK, MessageBoxIcon.Error);
                    return;
                }

                bhxhAccessToken = GetStr(apiKey, "access_token");
                bhxhIdToken = GetStr(apiKey, "id_token");
                bhxhPasswordHash = pwHash;
                SaveConfig();
                lblBhxhAuthStatus.Text = "Đã kết nối BHXH (" + user + ")";
                lblBhxhAuthStatus.ForeColor = Color.FromArgb(5, 150, 105);
            }
            catch (Exception ex)
            {
                lblBhxhAuthStatus.Text = "Lỗi: " + ex.Message;
                lblBhxhAuthStatus.ForeColor = Color.Crimson;
            }
            finally
            {
                btnBhxhLogin.Enabled = true;
            }
        }

        private void PickBhxhFiles()
        {
            using (var ofd = new OpenFileDialog())
            {
                ofd.Title = "Chọn nhiều file XML để gửi lên cổng BHXH";
                ofd.Filter = "XML files (*.xml)|*.xml|All files (*.*)|*.*";
                ofd.Multiselect = true;
                if (ofd.ShowDialog() != DialogResult.OK) return;

                foreach (string filePath in ofd.FileNames)
                {
                    bool exists = false;
                    foreach (var it in bhxhItems)
                    {
                        if (string.Equals(it.FullPath, filePath, StringComparison.OrdinalIgnoreCase)) { exists = true; break; }
                    }
                    if (!exists)
                    {
                        bhxhItems.Add(new FixFileItem
                        {
                            Name = Path.GetFileName(filePath),
                            FullPath = filePath,
                            Status = "Chờ gửi",
                            Message = "Sẵn sàng đẩy lên cổng BHXH"
                        });
                    }
                }
                RefreshBhxhGrid();
                lblBhxhSendStatus.Text = "Đã chọn " + bhxhItems.Count + " file.";
            }
        }

        private void RefreshBhxhGrid()
        {
            dgvBhxhFiles.Rows.Clear();
            for (int i = 0; i < bhxhItems.Count; i++)
            {
                var item = bhxhItems[i];
                dgvBhxhFiles.Rows.Add(i + 1, item.Name, item.Status, item.Message, item.FullPath);
            }
        }

        private static string EscapeDataStringLong(string s)
        {
            if (string.IsNullOrEmpty(s)) return "";
            const int chunkSize = 16000;
            var sb = new StringBuilder(s.Length);
            int i = 0;
            while (i < s.Length)
            {
                int len = Math.Min(chunkSize, s.Length - i);
                if (i + len < s.Length && char.IsHighSurrogate(s[i + len - 1]))
                {
                    len--;
                }
                sb.Append(Uri.EscapeDataString(s.Substring(i, len)).Replace("%20", "+"));
                i += len;
            }
            return sb.ToString();
        }

        private static StringContent BuildFormContent(params KeyValuePair<string, string>[] pairs)
        {
            var sb = new StringBuilder();
            for (int i = 0; i < pairs.Length; i++)
            {
                if (i > 0) sb.Append('&');
                sb.Append(EscapeDataStringLong(pairs[i].Key));
                sb.Append('=');
                sb.Append(EscapeDataStringLong(pairs[i].Value));
            }
            return new StringContent(sb.ToString(), Encoding.UTF8, "application/x-www-form-urlencoded");
        }

        private async Task SendBhxhFilesAsync()
        {
            if (string.IsNullOrEmpty(bhxhAccessToken))
            {
                MessageBox.Show("Vui lòng bấm 'Lấy Token' cổng BHXH trước.", "Thông báo", MessageBoxButtons.OK, MessageBoxIcon.Warning);
                return;
            }
            if (bhxhItems.Count == 0)
            {
                MessageBox.Show("Vui lòng chọn ít nhất 1 file XML cần gửi.", "Thông báo", MessageBoxButtons.OK, MessageBoxIcon.Warning);
                return;
            }

            string domain = Convert.ToString(cboBhxhDomain.SelectedItem ?? "https://egw.baohiemxahoi.gov.vn/api").TrimEnd('/');
            string endpoint = Convert.ToString(cboBhxhEndpoint.SelectedItem ?? "qd130/guiHoSoXmlQD3176").TrimStart('/');
            string targetUrl = domain + "/" + endpoint;
            string user = txtBhxhUser.Text.Trim();
            string loaiHoSo = string.IsNullOrWhiteSpace(txtBhxhLoaiHoSo.Text) ? "130" : txtBhxhLoaiHoSo.Text.Trim();
            SaveConfig();

            btnBhxhSend.Enabled = false;
            int okCount = 0;
            int errCount = 0;

            try
            {
                for (int i = 0; i < bhxhItems.Count; i++)
                {
                    var item = bhxhItems[i];
                    lblBhxhSendStatus.Text = string.Format("Đang gửi {0}/{1}...", i + 1, bhxhItems.Count);
                    try
                    {
                        string xmlText = File.ReadAllText(item.FullPath, Encoding.UTF8);
                        var mCskcb = Regex.Match(xmlText, @"<MACSKCB>\s*([^<\s]+)\s*<\/MACSKCB>", RegexOptions.IgnoreCase);
                        string cskcb = !string.IsNullOrWhiteSpace(txtBhxhMaCSKCB.Text)
                            ? txtBhxhMaCSKCB.Text.Trim()
                            : (mCskcb.Success ? mCskcb.Groups[1].Value.Trim() : (user.Length >= 5 ? user.Substring(0, 5) : user));
                        string tinh = !string.IsNullOrWhiteSpace(txtBhxhMaTinh.Text)
                            ? txtBhxhMaTinh.Text.Trim()
                            : (cskcb.Length >= 2 ? cskcb.Substring(0, 2) : "");
                        string b64 = Convert.ToBase64String(Encoding.UTF8.GetBytes(xmlText));

                        var req = new HttpRequestMessage(HttpMethod.Post, targetUrl);
                        req.Headers.TryAddWithoutValidation("accessToken", bhxhAccessToken);
                        req.Headers.TryAddWithoutValidation("tokenId", bhxhIdToken);
                        req.Headers.TryAddWithoutValidation("passwordHash", bhxhPasswordHash);
                        req.Content = BuildFormContent(
                            new KeyValuePair<string, string>("username", user),
                            new KeyValuePair<string, string>("loaiHoSo", loaiHoSo),
                            new KeyValuePair<string, string>("maTinh", tinh),
                            new KeyValuePair<string, string>("maCSKCB", cskcb),
                            new KeyValuePair<string, string>("fileHSBase64", b64)
                        );

                        var resp = await http.SendAsync(req);
                        string body = await resp.Content.ReadAsStringAsync();
                        if (string.IsNullOrWhiteSpace(body) || !body.TrimStart().StartsWith("{"))
                        {
                            item.Status = "Lỗi (" + (int)resp.StatusCode + ")";
                            item.Message = "Phản hồi không phải JSON";
                            errCount++;
                            continue;
                        }

                        var resObj = json.Deserialize<Dictionary<string, object>>(body);
                        string mkq = GetStr(resObj, "maKetQua");
                        string mgd = GetStr(resObj, "maGiaoDich");
                        string msg = GetStr(resObj, "thongDiep");
                        if (mkq == "200")
                        {
                            item.Status = "Thành công (200)";
                            item.Message = (string.IsNullOrEmpty(mgd) ? "" : "Mã GD: " + mgd + " | ") + (string.IsNullOrEmpty(msg) ? "Đã tiếp nhận" : msg);
                            okCount++;
                        }
                        else
                        {
                            item.Status = "Lỗi (" + mkq + ")";
                            item.Message = string.IsNullOrEmpty(msg) ? body : msg;
                            errCount++;
                        }
                    }
                    catch (Exception fex)
                    {
                        item.Status = "Lỗi";
                        item.Message = fex.Message;
                        errCount++;
                    }
                }

                RefreshBhxhGrid();
                string summary = string.Format("Hoàn tất đẩy cổng BHXH: {0} thành công, {1} lỗi (tổng {2} file).", okCount, errCount, bhxhItems.Count);
                lblBhxhSendStatus.Text = summary;
                MessageBox.Show(summary, errCount > 0 ? "Kết quả đẩy cổng (có lỗi)" : "Đẩy cổng BHXH thành công", MessageBoxButtons.OK, errCount > 0 ? MessageBoxIcon.Warning : MessageBoxIcon.Information);
            }
            finally
            {
                btnBhxhSend.Enabled = true;
            }
        }
    }
}
