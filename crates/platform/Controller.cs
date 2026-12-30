using System;
using System.Drawing;
using System.Windows.Forms;
using System.Runtime.InteropServices;
using System.Threading.Tasks;
using System.Diagnostics;
using Microsoft.Win32;
using System.Text;
using System.Globalization;

// Only the desktop process writes to stdin. Close the session when its heartbeat stops.
class ControlSessionWindow : Form
{
    [DllImport("user32.dll")]
    static extern bool RegisterHotKey(IntPtr h, int id, uint mod, uint key);
    [DllImport("user32.dll")]
    static extern bool UnregisterHotKey(IntPtr h, int id);
    [DllImport("user32.dll")]
    static extern IntPtr GetForegroundWindow();
    [DllImport("user32.dll")]
    static extern IntPtr WindowFromPoint(Point p);
    [DllImport("user32.dll")]
    static extern uint GetWindowThreadProcessId(IntPtr h, out int id);
    [DllImport("user32.dll")]
    static extern uint SendInput(uint n, INPUT[] input, int size);
    [StructLayout(LayoutKind.Sequential)]
    struct INPUT
    {
        public uint type;
        public Payload payload;
    }
    [StructLayout(LayoutKind.Explicit)]
    struct Payload
    {
        [FieldOffset(0)]
        public Mouse mouse;
        [FieldOffset(0)]
        public Keyboard key;
    }
    [StructLayout(LayoutKind.Sequential)]
    struct Mouse
    {
        public int x, y, data;
        public uint flags, time;
        public IntPtr extra;
    }
    [StructLayout(LayoutKind.Sequential)]
    struct Keyboard
    {
        public ushort vk, scan;
        public uint flags, time;
        public IntPtr extra;
    }
    bool isDragging = false;
    IntPtr dragWindow = IntPtr.Zero;
    IntPtr approvedWindow = IntPtr.Zero;
    Stopwatch timeSinceHeartbeat = Stopwatch.StartNew();
    Timer heartbeatTimer = new Timer { Interval = 200 };
    static bool IsNotepadWindow(IntPtr handle)
    {
        int id;
        GetWindowThreadProcessId(handle, out id);
        try
        {
            return String.Equals(Process.GetProcessById(id).ProcessName, "Notepad", StringComparison.OrdinalIgnoreCase);
        }
        catch
        {
            return false;
        }
    }
    static void SendSingleInput(INPUT input)
    {
        if (SendInput(1, new INPUT[] { input }, Marshal.SizeOf(typeof(INPUT))) != 1)
            throw new InvalidOperationException();
    }
    static void SendMouseInput(uint flags, int x = 0, int y = 0, int wheel = 0)
    {
        SendSingleInput(
            new INPUT { payload = new Payload { mouse = new Mouse { x = x, y = y, data = wheel, flags = flags } } });
    }
    void ReleaseMouseButton()
    {
        if (isDragging)
        {
            isDragging = false;
            dragWindow = IntPtr.Zero;
            try
            {
                SendMouseInput(4);
            }
            catch
            {
            }
        }
    }
    void HandleCommand(string line)
    {
        if (line == "stop")
        {
            Close();
            return;
        }
        string[] fields = line.Split(' ');
        timeSinceHeartbeat.Restart();
        if (fields[0] == "heartbeat")
            return;
        if (fields[0] == "up")
        {
            ReleaseMouseButton();
            return;
        }
        IntPtr target = GetForegroundWindow();
        if (!IsNotepadWindow(target) || (approvedWindow != IntPtr.Zero && approvedWindow != target)
            || (isDragging && target != dragWindow))
        {
            ReleaseMouseButton();
            throw new InvalidOperationException();
        }
        approvedWindow = target;
        if (fields[0] == "text")
        {
            string text = Encoding.UTF8.GetString(Convert.FromBase64String(fields[1]));
            if (text.Length > 128)
                throw new InvalidOperationException();
            foreach (char c in text)
            {
                if (Char.IsControl(c) || GetForegroundWindow() != target)
                    throw new InvalidOperationException();
                foreach (uint flags in new uint[] { 4, 6 })
                    SendSingleInput(
                        new INPUT { type = 1,
                                    payload = new Payload { key = new Keyboard { scan = c, flags = flags } } });
            }
            return;
        }
        if (fields[0] == "move")
        {
            SendMouseInput(1, Int32.Parse(fields[1]), Int32.Parse(fields[2]));
            return;
        }
        if (!IsNotepadWindow(WindowFromPoint(Cursor.Position)))
            throw new InvalidOperationException();
        switch (fields[0])
        {
        case "tap":
            SendMouseInput(2);
            isDragging = true;
            ReleaseMouseButton();
            break;
        case "right":
            SendMouseInput(8);
            SendMouseInput(16);
            break;
        case "down":
            if (!isDragging)
            {
                SendMouseInput(2);
                isDragging = true;
                dragWindow = target;
            }
            break;
        case "scroll":
            SendMouseInput(2048, 0, 0, Int32.Parse(fields[1]));
            break;
        default:
            throw new InvalidOperationException();
        }
    }
    void OnSessionSwitch(object sender, SessionSwitchEventArgs e)
    {
        if (e.Reason == SessionSwitchReason.SessionLock || e.Reason == SessionSwitchReason.ConsoleDisconnect)
            BeginInvoke(new Action(Close));
    }
    protected override void WndProc(ref Message m)
    {
        if (m.Msg == 0x312)
        {
            Close();
            return;
        }
        base.WndProc(ref m);
    }
    protected override void OnFormClosed(FormClosedEventArgs e)
    {
        heartbeatTimer.Stop();
        ReleaseMouseButton();
        UnregisterHotKey(Handle, 1);
        SystemEvents.SessionSwitch -= OnSessionSwitch;
        base.OnFormClosed(e);
    }
    protected override async void OnShown(EventArgs e)
    {
        base.OnShown(e);
        if (!RegisterHotKey(Handle, 1, 6, 0x7b))
        {
            Close();
            return;
        }
        SystemEvents.SessionSwitch += OnSessionSwitch;
        heartbeatTimer.Tick += (s, ev) =>
        {
            if (approvedWindow != IntPtr.Zero && GetForegroundWindow() != approvedWindow)
            {
                Close();
                return;
            }
            if (timeSinceHeartbeat.ElapsedMilliseconds > 3200)
                Close();
        };
        heartbeatTimer.Start();
        Console.WriteLine("ready");
        while (!IsDisposed)
        {
            string line = await Task.Run(() => Console.ReadLine());
            if (IsDisposed)
                return;
            if (line == null)
            {
                Close();
                return;
            }
            try
            {
                HandleCommand(line);
                Console.WriteLine("ok");
            }
            catch
            {
                ReleaseMouseButton();
                Console.WriteLine("denied");
                Close();
                return;
            }
        }
    }
    [STAThread]
    static void Main(string[] args)
    {
        Application.EnableVisualStyles();
        var sessionWindow = new ControlSessionWindow {
            TopMost = true, Text = "Bridge · " + args[0], Width = 420, Height = 112,
            StartPosition = FormStartPosition.CenterScreen, FormBorderStyle = FormBorderStyle.FixedDialog,
            MaximizeBox = false, MinimizeBox = false, Padding = new Padding(10),
            BackColor = Color.FromArgb(16, 30, 64)
        };
        var stop = new Button { Text = "Stop control · Ctrl+Alt+F12", Dock = DockStyle.Fill,
            BackColor = Color.FromArgb(180, 34, 58), ForeColor = Color.White,
            FlatStyle = FlatStyle.Flat, Font = new Font("Segoe UI", 11, FontStyle.Bold) };
        stop.FlatAppearance.BorderSize = 0;
        stop.Click += (s, e) => sessionWindow.Close();
        sessionWindow.Controls.Add(stop);
        Application.Run(sessionWindow);
    }
}
