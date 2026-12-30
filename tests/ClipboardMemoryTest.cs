using System;
using System.IO;
using System.Windows.Forms;
using System.Drawing;
using System.Linq;
class ClipboardMemoryTest
{
    static string input;
    static bool image;
    public static void Check(DataObject data)
    {
        if (!image)
        {
            if (data.GetText(TextDataFormat.UnicodeText) != File.ReadAllText(input))
                throw new InvalidDataException();
        }
        else
        {
            if (!data.ContainsImage())
                throw new InvalidDataException();
            var png = (MemoryStream)data.GetData("PNG", false);
            if (!png.ToArray().SequenceEqual(File.ReadAllBytes(input)))
                throw new InvalidDataException();
            using (var source = new Bitmap(input)) using (var bmp = new Bitmap(data.GetImage()))
            {
                if (bmp.Size != source.Size || bmp.GetPixel(120, 60).ToArgb() != source.GetPixel(120, 60).ToArgb())
                    throw new InvalidDataException();
            }
        }
    }
    [STAThread]
    static void Main(string[] args)
    {
        input = args[0];
        image = false;
        BridgeClipboard.CopyFile(input, image);
        input = args[1];
        image = true;
        BridgeClipboard.CopyFile(input, image);
        Console.WriteLine("Pass: WinForms DataObject UnicodeText, bitmap dimensions, opaque pixel, original PNG " +
                          "bytes. No OS clipboard access.");
    }
}
