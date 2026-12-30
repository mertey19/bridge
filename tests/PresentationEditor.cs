using System;
using System.Windows.Forms;
using System.Threading.Tasks;

internal sealed class PresentationEditor : Form
{
    private readonly TextBox editor = new TextBox { Multiline = true, Dock = DockStyle.Fill };
    private bool receivedKey;

    private PresentationEditor()
    {
        Text = "Bridge - presentation test editor";
        StartPosition = FormStartPosition.CenterScreen;
        Width = 480;
        Height = 230;
        TopMost = true;
        Controls.Add(editor);
        editor.KeyDown += (sender, args) => receivedKey = true;
    }

    protected override async void OnShown(EventArgs e)
    {
        base.OnShown(e);
        editor.Focus();
        Console.WriteLine(Handle.ToInt64());
        while (!IsDisposed)
        {
            var command = await Task.Run(() => Console.ReadLine());
            if (command != "check") { Close(); return; }
            Console.WriteLine(editor.Focused && editor.Text.Length == 0 && !receivedKey ? "untouched" : "failed");
        }
    }

    [STAThread]
    private static void Main()
    {
        Application.Run(new PresentationEditor());
    }
}
