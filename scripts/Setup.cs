using System;
using System.IO;
using System.IO.Compression;
using System.Reflection;
using System.Text;
using System.Windows.Forms;
class Setup
{
    static string Extract(string parent)
    {
        string dir = Path.GetFullPath(Path.Combine(parent, "Bridge-1.1.1-alpha.1"));
        if (Directory.Exists(dir))
            throw new IOException("Destination already exists: " + dir);
        Directory.CreateDirectory(dir);
        using (var raw = Assembly.GetExecutingAssembly().GetManifestResourceStream("bridge.zip")) using (
            var zip = new ZipArchive(raw, ZipArchiveMode.Read))
        {
            foreach (var entry in zip.Entries)
            {
                string target = Path.GetFullPath(Path.Combine(dir, entry.FullName));
                if (!target.StartsWith(dir + Path.DirectorySeparatorChar, StringComparison.OrdinalIgnoreCase))
                    throw new IOException();
                if (entry.Name.Length == 0)
                    continue;
                Directory.CreateDirectory(Path.GetDirectoryName(target));
                entry.ExtractToFile(target, false);
            }
        }
        return dir;
    }
    [STAThread]
    static int Main(string[] args)
    {
        try
        {
            if (args.Length == 2 && args[0] == "--extract")
            {
                Extract(args[1]);
                return 0;
            }
            string parent =
                Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData), "Programs");
            if (MessageBox.Show("Bridge 1.1.1 alpha 1 · Windows x64\nRequires Node.js 24.12 or later.\n" + parent +
                                    "\nInstall Bridge here?",
                                "Bridge", MessageBoxButtons.OKCancel) != DialogResult.OK)
                return 1;
            var dir = Extract(parent);
            MessageBox.Show("Installation complete. Open Bridge.cmd to start.\n" + dir, "Bridge");
            System.Diagnostics.Process.Start("explorer.exe", dir);
            return 0;
        }
        catch (Exception ex)
        {
            if (args.Length == 0)
                MessageBox.Show(ex.Message, "Bridge");
            return 2;
        }
    }
}
