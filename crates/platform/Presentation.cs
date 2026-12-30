using System;
using System.Diagnostics;
using System.Runtime.InteropServices;
using System.Text;
using System.Web.Script.Serialization;

internal static class PowerPointControl
{
    [DllImport("user32.dll")] private static extern IntPtr GetForegroundWindow();
    [DllImport("user32.dll")] private static extern uint GetWindowThreadProcessId(IntPtr window, out uint processId);
    [DllImport("user32.dll", CharSet = CharSet.Unicode)]
    private static extern int GetClassName(IntPtr window, StringBuilder className, int capacity);

    private static bool HasForegroundWindow(int processId, string expectedClass)
    {
        IntPtr window = GetForegroundWindow();
        uint foregroundProcessId;
        GetWindowThreadProcessId(window, out foregroundProcessId);
        var className = new StringBuilder(128);
        return foregroundProcessId == processId && GetClassName(window, className, className.Capacity) > 0 &&
            string.Equals(className.ToString(), expectedClass, StringComparison.OrdinalIgnoreCase);
    }

    private static int Reject(string reason)
    {
        Console.Error.WriteLine(reason);
        return 1;
    }

    [STAThread]
    private static int Main(string[] args)
    {
        Console.OutputEncoding = new UTF8Encoding(false);
        if (args.Length != 1) return Reject("unsupported");
        try
        {
            var processes = Process.GetProcessesByName("POWERPNT");
            if (processes.Length != 1) return Reject("window");
            int powerPointProcessId = processes[0].Id;
            dynamic powerPoint = Marshal.GetActiveObject("PowerPoint.Application");
            dynamic slideShow;
            string operation = args[0];
            if (operation == "start")
            {
                if (powerPoint.Presentations.Count != 1 || powerPoint.SlideShowWindows.Count != 0) return Reject("window");
                dynamic settings = powerPoint.ActivePresentation.SlideShowSettings;
                if (!HasForegroundWindow(powerPointProcessId, "PPTFrameClass")) return Reject("focus");
                slideShow = settings.Run();
            }
            else
            {
                if (powerPoint.SlideShowWindows.Count != 1) return Reject("window");
                slideShow = powerPoint.SlideShowWindows.Item(1);
            }

            dynamic slideView = slideShow.View;
            string name = slideShow.Presentation.Name;
            // Never redirect input or activate an application on the remote sender's behalf.
            if (operation != "start" && !HasForegroundWindow(powerPointProcessId, "screenClass")) return Reject("focus");
            switch (operation)
            {
                case "next": slideView.Next(); break;
                case "previous": slideView.Previous(); break;
                case "black": slideView.State = (int)slideView.State == 3 ? 1 : 3; break;
                case "exit": slideView.Exit(); break;
                case "status": case "start": break;
                default: return Reject("unsupported");
            }

            bool running = powerPoint.SlideShowWindows.Count == 1 && operation != "exit";
            int? slide = null;
            bool? black = null;
            if (running)
            {
                try
                {
                    int position = slideView.CurrentShowPosition;
                    if (position > 0) slide = position;
                    black = (int)slideView.State == 3;
                }
                catch (COMException) { }
            }
            Console.WriteLine(new JavaScriptSerializer().Serialize(new {name, slide, black, running}));
            return 0;
        }
        catch (COMException) { return Reject("window"); }
        catch (Exception error) { return Reject(error.GetType().Name); }
    }
}
