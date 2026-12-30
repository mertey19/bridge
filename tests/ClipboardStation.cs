using System;
using System.IO;
using System.Runtime.InteropServices;
using System.Windows.Forms;
using System.Drawing;

class ClipboardStation
{
    [DllImport("user32.dll", CharSet = CharSet.Unicode, SetLastError = true)]
    static extern IntPtr CreateWindowStation(string name, uint flags, uint access, IntPtr securityAttributes);
    [DllImport("user32.dll", SetLastError = true)]
    static extern bool SetProcessWindowStation(IntPtr station);
    [DllImport("user32.dll")]
    static extern IntPtr GetProcessWindowStation();
    [DllImport("user32.dll", CharSet = CharSet.Unicode, SetLastError = true)]
    static extern IntPtr CreateDesktop(string name, IntPtr device, IntPtr mode, uint flags, uint access, IntPtr securityAttributes);
    [DllImport("user32.dll", SetLastError = true)]
    static extern bool SetThreadDesktop(IntPtr desktop);
    [STAThread]
    static int Main(string[] args)
    {
#if BRIDGE_HOSTED_TEST
        if (Environment.GetEnvironmentVariable("GITHUB_ACTIONS") != "true" ||
            Environment.GetEnvironmentVariable("BRIDGE_RUNNER") != "github-hosted")
            return 16;
#else
        var originalStation = GetProcessWindowStation();
        const uint clipboardAndDesktop = 0x0002 | 0x0008 | 0x0004 | 0x0010 | 0x0020;
        var station = CreateWindowStation("BridgeTest" + Guid.NewGuid().ToString("N"), 1, clipboardAndDesktop, IntPtr.Zero);
        if (station == IntPtr.Zero)
        {
            Console.WriteLine("CreateWindowStation error " + Marshal.GetLastWin32Error());
            return 10;
        }
        if (originalStation == station || !SetProcessWindowStation(station))
        {
            Console.WriteLine("SetProcessWindowStation error " + Marshal.GetLastWin32Error());
            return 10;
        }
        var desktop = CreateDesktop("BridgeTest", IntPtr.Zero, IntPtr.Zero, 0, 0x1ff, IntPtr.Zero);
        if (desktop == IntPtr.Zero || !SetThreadDesktop(desktop) || GetProcessWindowStation() != station)
            return 11;
#endif
        return CheckPaste(args);
    }
    [System.Runtime.CompilerServices.MethodImpl(System.Runtime.CompilerServices.MethodImplOptions.NoInlining)]
    static int CheckPaste(string[] args)
    {
        BridgeClipboard.CopyFile(args[0], false);
        if (Clipboard.GetText() != File.ReadAllText(args[0]))
            return 12;
        using (var edit = new TextBox())
        {
            edit.Multiline = true;
            edit.Paste();
            if (edit.Text != File.ReadAllText(args[0]))
                return 13;
        }
        BridgeClipboard.CopyFile(args[1], true);
        using (var img = Clipboard.GetImage()) using (var src = new Bitmap(args[1]))
        {
            if (img == null || img.Size != src.Size)
                return 14;
            using (var actual = new Bitmap(img))
            {
                if (actual.GetPixel(120, 60).ToArgb() != src.GetPixel(120, 60).ToArgb())
                    return 15;
            }
            Console.WriteLine("Win32 clipboard: Unicode paste + PNG bitmap " + img.Width + "x" + img.Height +
                              " passed.");
        }
        using (var document = new RichTextBox())
        {
            var bitmap = DataFormats.GetFormat(DataFormats.Bitmap);
            if (!document.CanPaste(bitmap))
                return 17;
            document.Paste(bitmap);
            if (!document.Rtf.Contains(@"\pict") && !document.Rtf.Contains(@"\object"))
                return 18;
            Console.WriteLine("RichTextBox pasted a bitmap into the document.");
        }
        return 0;
    }
}
