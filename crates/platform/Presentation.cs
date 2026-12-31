using System;
using System.Diagnostics;
using System.IO;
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

    private static string ExportSlideThumbnail(dynamic slide, int width, double aspect)
    {
        string file = Path.Combine(Path.GetTempPath(), Guid.NewGuid().ToString("N") + ".jpg");
        try
        {
            for (int thumbnailWidth = width; thumbnailWidth >= 128; thumbnailWidth /= 2)
            {
                slide.Export(file, "JPG", thumbnailWidth, (int)Math.Round(thumbnailWidth / aspect));
                byte[] bytes = File.ReadAllBytes(file);
                if (bytes.Length <= 79000) return Convert.ToBase64String(bytes);
            }
            return null;
        }
        finally { File.Delete(file); }
    }

    private static string ReadSpeakerNotes(dynamic slide)
    {
        foreach (dynamic shape in slide.NotesPage.Shapes)
        {
            // PowerPoint also places dates, footers and slide numbers on the notes page.
            if ((int)shape.Type != 14 || (int)shape.PlaceholderFormat.Type != 2 ||
                (int)shape.HasTextFrame == 0 || (int)shape.TextFrame.HasText == 0) continue;
            string text = shape.TextFrame.TextRange.Text;
            return text.Length <= 2048 ? text : text.Substring(0, 2048) + "…";
        }
        return "";
    }

    private static object ReadPresenterView(dynamic show, int processId)
    {
        dynamic view = show.View;
        dynamic deck = show.Presentation;
        dynamic current = view.Slide;
        int position = view.CurrentShowPosition;
        int currentSlideIndex = current.SlideIndex;
        double aspect = (double)deck.PageSetup.SlideWidth / (double)deck.PageSetup.SlideHeight;
        if (aspect < 0.25 || aspect > 5) throw new NotSupportedException();
        string image = ExportSlideThumbnail(current, 640, aspect);
        string next = null;
        dynamic settings = deck.SlideShowSettings;
        int showRange = settings.RangeType;
        // A custom show can reorder the deck, so SlideIndex cannot predict its next slide.
        int lastSlideIndex = showRange == 1 ? (int)deck.Slides.Count : showRange == 2 ? (int)settings.EndingSlide : currentSlideIndex;
        for (int slideIndex = currentSlideIndex + 1; slideIndex <= lastSlideIndex; slideIndex++)
        {
            dynamic candidate = deck.Slides.Item(slideIndex);
            if ((int)candidate.SlideShowTransition.Hidden != 0) continue;
            next = ExportSlideThumbnail(candidate, 360, aspect);
            break;
        }
        string notes = ReadSpeakerNotes(current);
        string name = deck.Name;
        bool black = (int)view.State == 3;
        if ((int)view.Slide.SlideIndex != currentSlideIndex || !HasForegroundWindow(processId, "screenClass"))
            throw new COMException();
        return new { name, slide = position, running = true, black, image, next, notes, aspect };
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
                case "preview":
                    object snapshot = ReadPresenterView(slideShow, powerPointProcessId);
                    Console.WriteLine(new JavaScriptSerializer().Serialize(snapshot));
                    return 0;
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
