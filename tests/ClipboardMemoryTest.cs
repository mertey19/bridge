using System;
using System.IO;
using System.Windows.Forms;
using System.Drawing;
using System.Linq;
class ClipboardMemoryTest
{
    static string inputPath;
    static bool expectImage;
    public static void Check(DataObject data)
    {
        if (!expectImage)
        {
            if (data.GetText(TextDataFormat.UnicodeText) != File.ReadAllText(inputPath))
                throw new InvalidDataException();
        }
        else
        {
            if (!data.ContainsImage())
                throw new InvalidDataException();
            var png = (MemoryStream)data.GetData("PNG", false);
            if (!png.ToArray().SequenceEqual(File.ReadAllBytes(inputPath)))
                throw new InvalidDataException();
            using (var source = new Bitmap(inputPath)) using (var clipboardImage = new Bitmap(data.GetImage()))
            {
                if (clipboardImage.Size != source.Size || clipboardImage.GetPixel(120, 60).ToArgb() != source.GetPixel(120, 60).ToArgb())
                    throw new InvalidDataException();
            }
        }
    }
    [STAThread]
    static void Main(string[] args)
    {
        inputPath = args[0];
        expectImage = false;
        BridgeClipboard.CopyFile(inputPath, expectImage);
        inputPath = args[1];
        expectImage = true;
        BridgeClipboard.CopyFile(inputPath, expectImage);
        Console.WriteLine("Pass: WinForms DataObject UnicodeText, bitmap dimensions, opaque pixel, original PNG " +
                          "bytes. No OS clipboard access.");
    }
}
