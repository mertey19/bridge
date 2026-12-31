using System;
using System.IO;
using System.IO.Compression;
using System.Reflection;
using System.Text;
using System.Windows.Forms;
class BridgeInstaller
{
    static string ExtractRuntime(string installRoot)
    {
        string installDirectory = Path.GetFullPath(Path.Combine(installRoot, "Bridge-1.3.0-alpha.1"));
        if (Directory.Exists(installDirectory))
            throw new IOException("Destination already exists: " + installDirectory);
        Directory.CreateDirectory(installDirectory);
        using (var embeddedArchive = Assembly.GetExecutingAssembly().GetManifestResourceStream("bridge.zip")) using (
            var archive = new ZipArchive(embeddedArchive, ZipArchiveMode.Read))
        {
            foreach (var entry in archive.Entries)
            {
                string target = Path.GetFullPath(Path.Combine(installDirectory, entry.FullName));
                if (!target.StartsWith(installDirectory + Path.DirectorySeparatorChar, StringComparison.OrdinalIgnoreCase))
                    throw new IOException();
                if (entry.Name.Length == 0)
                    continue;
                Directory.CreateDirectory(Path.GetDirectoryName(target));
                entry.ExtractToFile(target, false);
            }
        }
        return installDirectory;
    }
    [STAThread]
    static int Main(string[] args)
    {
        try
        {
            if (args.Length == 2 && args[0] == "--extract")
            {
                ExtractRuntime(args[1]);
                return 0;
            }
            string installRoot =
                Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData), "Programs");
            if (MessageBox.Show("Bridge 1.3.0 alpha 1 · Windows x64\nRequires Node.js 24.12 or later.\n" + installRoot +
                                    "\nInstall Bridge here?",
                                "Bridge", MessageBoxButtons.OKCancel) != DialogResult.OK)
                return 1;
            var installDirectory = ExtractRuntime(installRoot);
            MessageBox.Show("Installation complete. Open Bridge.cmd to start.\n" + installDirectory, "Bridge");
            System.Diagnostics.Process.Start("explorer.exe", installDirectory);
            return 0;
        }
        catch (Exception error)
        {
            if (args.Length == 0)
                MessageBox.Show(error.Message, "Bridge");
            return 2;
        }
    }
}
