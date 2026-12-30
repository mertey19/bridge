using System;
using System.IO;
using System.Text;
using System.Drawing;
using System.Drawing.Imaging;
using System.Windows.Forms;
using System.Runtime.InteropServices;

internal static class BridgeClipboard
{
    private static void Publish(DataObject formats)
    {
#if BRIDGE_MEMORY_TEST
        ClipboardMemoryTest.Check(formats);
#else
        Clipboard.SetDataObject(formats, true, 5, 80);
#endif
    }
    internal static void CopyFile(string path, bool png)
    {
        if (new FileInfo(path).Length > 20L * 1024 * 1024)
            throw new InvalidDataException();
        if (!png)
        {
            var text = new DataObject();
            text.SetText(File.ReadAllText(path, new UTF8Encoding(false, true)), TextDataFormat.UnicodeText);
            Publish(text);
            return;
        }
        using (var original = Image.FromFile(path))
        {
            if (original.RawFormat.Guid != ImageFormat.Png.Guid || (long)original.Width * original.Height > 36000000)
                throw new InvalidDataException();
            using (var bmp = new Bitmap(original.Width, original.Height, PixelFormat.Format24bppRgb))
            {
                using (var surface = Graphics.FromImage(bmp))
                {
                    surface.Clear(Color.White);
                    surface.DrawImageUnscaled(original, 0, 0);
                }
                var formats = new DataObject();
                formats.SetImage(bmp);
                using (var stream = new MemoryStream(File.ReadAllBytes(path)))
                {
                    formats.SetData("PNG", false, stream);
                    Publish(formats);
                }
            }
        }
    }
#if !BRIDGE_TEST
    [STAThread]
    static int Main(string[] args)
    {
        try
        {
            if (args.Length != 1 || (args[0] != "png" && args[0] != "text"))
                return 2;
            string file = Encoding.UTF8.GetString(Convert.FromBase64String(Console.ReadLine()));
            CopyFile(file, args[0] == "png");
            return 0;
        }
        catch
        {
            return 1;
        }
    }
#endif
}
