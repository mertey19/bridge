using System;
using System.Diagnostics;
using System.Drawing;
using System.Drawing.Imaging;
using System.IO;
using System.Runtime.InteropServices;
using System.Text;
using System.Threading.Tasks;
using System.Windows.Forms;
using Microsoft.Win32;

internal static class Companion
{
    const string Verb = @"Software\Classes\*\shell\BridgeLocal.Send";
    const int MaxBytes = 4 * 1024 * 1024;

    [DllImport("user32.dll")] static extern uint GetClipboardSequenceNumber();
    [DllImport("user32.dll")] static extern IntPtr GetForegroundWindow();
    [DllImport("user32.dll")] static extern int GetClassName(IntPtr window, StringBuilder name, int capacity);
    [DllImport("user32.dll")] static extern uint GetWindowThreadProcessId(IntPtr window, out int processId);

    static string Shell {
        get {
            var helper = new FileInfo(Application.ExecutablePath);
            return Path.Combine(helper.Directory.Parent.Parent.Parent.FullName, "bridge.exe");
        }
    }

    static void ConfigureExplorer(bool enabled)
    {
        if (!enabled) {
            Registry.CurrentUser.DeleteSubKeyTree(Verb, false);
            return;
        }
        if (!File.Exists(Shell)) throw new FileNotFoundException();
        using (var verb = Registry.CurrentUser.CreateSubKey(Verb)) {
            verb.SetValue("", "Send with Bridge");
            verb.SetValue("Icon", "\"" + Shell + "\",0");
            verb.SetValue("MultiSelectModel","Single");
            using (var command = verb.CreateSubKey("command"))
                command.SetValue("", "\"" + Application.ExecutablePath + "\" share \"%1\"");
        }
    }

    static void OfferFile(string file)
    {
        if (!File.Exists(Shell) || !Path.IsPathRooted(file) || file.StartsWith(@"\\") || !File.Exists(file)) return;
        string inbox = Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData), "BridgeLocal", "Selections");
        Directory.CreateDirectory(inbox);
        if ((File.GetAttributes(inbox) & FileAttributes.ReparsePoint) != 0) return;
        string token = Path.Combine(inbox, Guid.NewGuid().ToString("D"));
        File.WriteAllText(token + ".tmp", file, new UTF8Encoding(false));
        File.Move(token + ".tmp", token + ".selection");
        foreach (Process process in Process.GetProcessesByName("bridge")) {
            try {
                if (String.Equals(process.MainModule.FileName, Shell, StringComparison.OrdinalIgnoreCase)) return;
            } catch { }
        }
        Process.Start(Shell);
    }

    static byte[] Capture()
    {
        var data = Clipboard.GetDataObject();
        if (data == null || data.GetDataPresent("ExcludeClipboardContentFromMonitorProcessing") ||
            data.GetDataPresent("CanIncludeInClipboardHistory") || data.GetDataPresent("CanUploadToCloudClipboard") ||
            data.GetDataPresent("Clipboard Viewer Ignore") || data.GetDataPresent("PasswordManager")) return null;
        if (Clipboard.ContainsImage()) {
            using (var image = Clipboard.GetImage())
            using (var buffer = new MemoryStream()) {
                if (image == null || (long)image.Width * image.Height > 12000000) return null;
                buffer.WriteByte(1);
                image.Save(buffer, ImageFormat.Png);
                return buffer.Length <= MaxBytes + 1 ? buffer.ToArray() : null;
            }
        }
        if (!Clipboard.ContainsText()) return null;
        string text = Clipboard.GetText();
        if (text.Length == 0 || text.Length > 65536) return null;
        return Encoding.UTF8.GetBytes("\0" + text);
    }

    static void WatchClipboard()
    {
        uint lastSequence = GetClipboardSequenceNumber();
        var tick = new Timer {Interval=400};
        tick.Tick += (sender, args) => {
            uint current = GetClipboardSequenceNumber();
            if (current == lastSequence) return;
            lastSequence = current;
            try {
                byte[] packet = Capture();
                if (packet != null && current == GetClipboardSequenceNumber())
                    Console.WriteLine("copy " + Convert.ToBase64String(packet));
            } catch (ExternalException) { }
        };
        tick.Start();
        using (var dispatcher = new Control()) {
            dispatcher.CreateControl();
            SystemEvents.SessionSwitch += (sender, args) => Application.Exit();
            dispatcher.BeginInvoke(new Action(() => Console.WriteLine("ready")));
            Task.Run(() => {
                using (var inputPipe = new StreamReader(Console.OpenStandardInput(), Encoding.UTF8, true)) {
                    string line;
                    while ((line = inputPipe.ReadLine()) != null) {
                        byte[] packet;
                        try {
                            packet = Convert.FromBase64String(line.TrimStart('\uFEFF'));
                        } catch (FormatException) {
                            Console.WriteLine("failed");
                            continue;
                        }
                        dispatcher.Invoke(new Action(() => {
                            try {
                                var formats = new DataObject();
                                formats.SetData("ExcludeClipboardContentFromMonitorProcessing", false, new MemoryStream(new byte[] {1}));
                                if (packet[0] == 0) {
                                    formats.SetText(Encoding.UTF8.GetString(packet,1,packet.Length-1), TextDataFormat.UnicodeText);
                                    Clipboard.SetDataObject(formats,true,3,50);
                                } else {
                                    using (var input = new MemoryStream(packet,1,packet.Length-1))
                                    using (var image = Image.FromStream(input)) {
                                        formats.SetImage(image);
                                        Clipboard.SetDataObject(formats,true,3,50);
                                    }
                                }
                                lastSequence = GetClipboardSequenceNumber();
                                Console.WriteLine("ok");
                            } catch { Console.WriteLine("failed"); }
                        }));
                    }
                }
                dispatcher.BeginInvoke(new Action(Application.Exit));
            });
            Application.Run();
        }
    }

    class NoticeWindow : Form {
        protected override bool ShowWithoutActivation { get { return true; } }
    }
    sealed class PointerWindow : Form {
        protected override bool ShowWithoutActivation { get { return true; } }
        protected override CreateParams CreateParams {
            get { var settings = base.CreateParams; settings.ExStyle |= 0x08000000 | 0x20 | 0x80; return settings; }
        }
        protected override void OnPaint(PaintEventArgs args) {
            args.Graphics.SmoothingMode = System.Drawing.Drawing2D.SmoothingMode.AntiAlias;
            args.Graphics.FillEllipse(Brushes.Crimson, 0,0,22,22);
            args.Graphics.FillEllipse(Brushes.White, 6,6,10,10);
        }
    }

    static bool IsSlideShow(IntPtr window) {
        int processId;
        GetWindowThreadProcessId(window, out processId);
        var className = new StringBuilder(128);
        if (GetClassName(window,className,128)==0 || className.ToString()!="screenClass") return false;
        using (var process = Process.GetProcessById(processId))
            return process.ProcessName.Equals("POWERPNT",StringComparison.OrdinalIgnoreCase);
    }

    static void ShowPointer(int x,int y) {
        var window = GetForegroundWindow();
        if (!IsSlideShow(window) || x<0 || x>1000 || y<0 || y>1000) throw new InvalidOperationException();
        var screen = Screen.FromHandle(window).Bounds;
        var point = new Point(screen.Left + screen.Width*x/1000 - 11,screen.Top + screen.Height*y/1000 - 11);
        using(var dot=new PointerWindow { FormBorderStyle=FormBorderStyle.None, StartPosition=FormStartPosition.Manual,
            TopMost=true,ShowInTaskbar=false,BackColor=Color.Lime,TransparencyKey=Color.Lime,Bounds=new Rectangle(point,new Size(22,22)) })
        using(var timer=new Timer { Interval=45 }) {
            var elapsed=Stopwatch.StartNew();
            timer.Tick+=(sender,args)=>{ if(elapsed.ElapsedMilliseconds>1250 || GetForegroundWindow()!=window) dot.Close(); };
            timer.Start();
            dot.Shown += (sender,args) => Console.WriteLine("ready");
            Application.Run(dot);
        }
    }

    static void Notify() {
        string senderName = Encoding.UTF8.GetString(Convert.FromBase64String(Console.ReadLine()));
        string file = Encoding.UTF8.GetString(Convert.FromBase64String(Console.ReadLine()));
        var area = Screen.PrimaryScreen.WorkingArea;
        using(var notice = new NoticeWindow { Text="Bridge", FormBorderStyle=FormBorderStyle.FixedToolWindow,
            TopMost=true, ShowInTaskbar=false, StartPosition=FormStartPosition.Manual,
            Location=new Point(area.Right-392,area.Bottom-208), ClientSize=new Size(360,156),
            Font=new Font("Segoe UI",10), BackColor=SystemColors.Window, ForeColor=SystemColors.WindowText })
        using(var timeout=new Timer { Interval=30000 }) {
            var heading = new Label { Text=senderName + " wants to send a file", AutoEllipsis=true, UseMnemonic=false, Bounds=new Rectangle(18,15,322,27) };
            var detail = new Label { Text=file, UseMnemonic=false, AutoEllipsis=true, Bounds=new Rectangle(18,43,322,52) };
            var accept = new Button { Text="Accept", Bounds=new Rectangle(238,104,102,36), BackColor=Color.RoyalBlue, ForeColor=Color.White, FlatStyle=FlatStyle.Flat };
            var decline = new Button { Text="Decline", Bounds=new Rectangle(124,104,102,36), UseVisualStyleBackColor=true };
            notice.Controls.AddRange(new Control[] {heading,detail,decline,accept});
            accept.Click+=(sender,args)=>{ Console.WriteLine("accept"); notice.Close(); };
            decline.Click+=(sender,args)=>{ Console.WriteLine("denied"); notice.Close(); };
            timeout.Tick+=(sender,args)=>notice.Close();
            timeout.Start();
            Application.Run(notice);
        }
    }

    [STAThread]
    static int Main(string[] args) {
        try {
            Console.SetOut(new StreamWriter(Console.OpenStandardOutput(),new UTF8Encoding(false)) { AutoFlush=true });
            Application.EnableVisualStyles();
            switch(args[0]) {
                case "register": ConfigureExplorer(args[1]=="on"); break;
                case "share": OfferFile(args[1]); break;
                case "notify": Notify(); break;
                case "watch": WatchClipboard(); break;
                case "pointer": ShowPointer(Int32.Parse(args[1]),Int32.Parse(args[2])); break;
                default: return 2;
            }
            return 0;
        } catch { return 1; }
    }
}
