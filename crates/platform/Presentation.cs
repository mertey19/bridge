using System;
using System.Diagnostics;
using System.Runtime.InteropServices;
using System.Text;
using System.Web.Script.Serialization;

internal static class Presentation
{
    [DllImport("user32.dll")] private static extern IntPtr GetForegroundWindow();
    [DllImport("user32.dll")] private static extern uint GetWindowThreadProcessId(IntPtr window, out uint process);
    [DllImport("user32.dll", CharSet = CharSet.Unicode)]
    private static extern int GetClassName(IntPtr window, StringBuilder name, int capacity);

    private static bool HasFocus(int process, string expectedClass)
    {
        IntPtr window = GetForegroundWindow();
        uint owner;
        GetWindowThreadProcessId(window, out owner);
        var name = new StringBuilder(128);
        return owner == process && GetClassName(window, name, name.Capacity) > 0 &&
            string.Equals(name.ToString(), expectedClass, StringComparison.OrdinalIgnoreCase);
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
            int owner = processes[0].Id;
            dynamic app = Marshal.GetActiveObject("PowerPoint.Application");
            dynamic show;
            if (args[0] == "start")
            {
                if (app.Presentations.Count != 1 || app.SlideShowWindows.Count != 0) return Reject("window");
                dynamic settings = app.ActivePresentation.SlideShowSettings;
                if (!HasFocus(owner, "PPTFrameClass")) return Reject("focus");
                show = settings.Run();
            }
            else
            {
                if (app.SlideShowWindows.Count != 1) return Reject("window");
                show = app.SlideShowWindows.Item(1);
            }

            dynamic view = show.View;
            string name = show.Presentation.Name;
            // Never redirect input or activate an application on the remote sender's behalf.
            if (args[0] != "start" && !HasFocus(owner, "screenClass")) return Reject("focus");
            switch (args[0])
            {
                case "next": view.Next(); break;
                case "previous": view.Previous(); break;
                case "black": view.State = (int)view.State == 3 ? 1 : 3; break;
                case "exit": view.Exit(); break;
                case "status": case "start": break;
                default: return Reject("unsupported");
            }

            bool running = app.SlideShowWindows.Count == 1 && args[0] != "exit";
            int? slide = null;
            bool? black = null;
            if (running)
            {
                try
                {
                    int position = view.CurrentShowPosition;
                    if (position > 0) slide = position;
                    black = (int)view.State == 3;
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
