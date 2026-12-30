using System;
using System.Drawing;
using System.Windows.Forms;
using System.Runtime.InteropServices;
using System.Threading.Tasks;
using System.Diagnostics;
using Microsoft.Win32;
using System.Text;

// Only the desktop process writes to stdin. Close the session when its heartbeat stops.
class ControlSessionWindow : Form
{
    [DllImport("user32.dll")]
    static extern bool RegisterHotKey(IntPtr windowHandle, int id, uint modifiers, uint key);
    [DllImport("user32.dll")]
    static extern bool UnregisterHotKey(IntPtr windowHandle, int id);
    [DllImport("user32.dll")]
    static extern IntPtr GetForegroundWindow();
    [DllImport("user32.dll")]
    static extern IntPtr WindowFromPoint(Point screenPoint);
    [DllImport("user32.dll")]
    static extern uint GetWindowThreadProcessId(IntPtr windowHandle, out int processId);
    [DllImport("user32.dll")]
    static extern uint SendInput(uint inputCount, NativeInput[] input, int inputSize);
    [StructLayout(LayoutKind.Sequential)]
    struct NativeInput
    {
        public uint type;
        public InputPayload payload;
    }
    [StructLayout(LayoutKind.Explicit)]
    struct InputPayload
    {
        [FieldOffset(0)]
        public MouseInput mouse;
        [FieldOffset(0)]
        public KeyboardInput key;
    }
    [StructLayout(LayoutKind.Sequential)]
    struct MouseInput
    {
        public int x, y, data;
        public uint flags, time;
        public IntPtr extra;
    }
    [StructLayout(LayoutKind.Sequential)]
    struct KeyboardInput
    {
        public ushort virtualKey, scanCode;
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
        int processId;
        GetWindowThreadProcessId(handle, out processId);
        try
        {
            return String.Equals(Process.GetProcessById(processId).ProcessName, "Notepad", StringComparison.OrdinalIgnoreCase);
        }
        catch
        {
            return false;
        }
    }
    static void SendSingleInput(NativeInput input)
    {
        if (SendInput(1, new NativeInput[] { input }, Marshal.SizeOf(typeof(NativeInput))) != 1)
            throw new InvalidOperationException();
    }
    static void SendMouseInput(uint flags, int deltaX = 0, int deltaY = 0, int wheelDelta = 0)
    {
        SendSingleInput(
            new NativeInput {
                payload = new InputPayload {
                    mouse = new MouseInput { x = deltaX, y = deltaY, data = wheelDelta, flags = flags }
                }
            });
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
            foreach (char character in text)
            {
                if (Char.IsControl(character) || GetForegroundWindow() != target)
                    throw new InvalidOperationException();
                foreach (uint flags in new uint[] { 4, 6 })
                    SendSingleInput(
                        new NativeInput {
                            type = 1,
                            payload = new InputPayload {
                                key = new KeyboardInput { scanCode = character, flags = flags }
                            }
                        });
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
    void OnSessionSwitch(object sender, SessionSwitchEventArgs eventArgs)
    {
        if (eventArgs.Reason == SessionSwitchReason.SessionLock || eventArgs.Reason == SessionSwitchReason.ConsoleDisconnect)
            BeginInvoke(new Action(Close));
    }
    protected override void WndProc(ref Message message)
    {
        if (message.Msg == 0x312)
        {
            Close();
            return;
        }
        base.WndProc(ref message);
    }
    protected override void OnFormClosed(FormClosedEventArgs eventArgs)
    {
        heartbeatTimer.Stop();
        ReleaseMouseButton();
        UnregisterHotKey(Handle, 1);
        SystemEvents.SessionSwitch -= OnSessionSwitch;
        base.OnFormClosed(eventArgs);
    }
    protected override async void OnShown(EventArgs eventArgs)
    {
        base.OnShown(eventArgs);
        if (!RegisterHotKey(Handle, 1, 6, 0x7b))
        {
            Close();
            return;
        }
        SystemEvents.SessionSwitch += OnSessionSwitch;
        heartbeatTimer.Tick += (sender, tick) =>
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
        var stopButton = new Button { Text = "Stop control · Ctrl+Alt+F12", Dock = DockStyle.Fill,
            BackColor = Color.FromArgb(180, 34, 58), ForeColor = Color.White,
            FlatStyle = FlatStyle.Flat, Font = new Font("Segoe UI", 11, FontStyle.Bold) };
        stopButton.FlatAppearance.BorderSize = 0;
        stopButton.Click += (sender, eventArgs) => sessionWindow.Close();
        sessionWindow.Controls.Add(stopButton);
        Application.Run(sessionWindow);
    }
}
