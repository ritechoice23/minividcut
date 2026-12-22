// The Windows .NET Framework compiler embeds the layout and artwork in one helper.
// No application runtime or WebView is required before NSIS installs MiniVidCut.
using System;
using System.IO;
using System.Reflection;
using System.Text;
using System.Windows;
using System.Windows.Controls;
using System.Windows.Input;
using System.Windows.Markup;
using System.Windows.Media;
using System.Windows.Media.Imaging;
using Forms = System.Windows.Forms;

internal static class Setup
{
    private static readonly Assembly App = Assembly.GetExecutingAssembly();
    private static readonly string LocationFile = Path.Combine(AppDomain.CurrentDomain.BaseDirectory, "location");

    private static BitmapFrame Image(string resource)
    {
        using (Stream stream = App.GetManifestResourceStream(resource))
            return BitmapFrame.Create(stream, BitmapCreateOptions.None, BitmapCacheOption.OnLoad);
    }

    private static string InstallPath(string input, long requiredBytes)
    {
        string path = input.Trim().TrimEnd('\\');
        if (path.Length < 4 || path[1] != ':' || path[2] != '\\' || !char.IsLetter(path[0])
            || path.IndexOf(':', 2) >= 0 || path.IndexOfAny(new[] { '*', '?', '/', '"' }) >= 0)
            throw new ArgumentException("Choose a folder on a local drive, such as C:\\Apps\\MiniVidCut.");
        foreach (string part in path.Substring(3).Split('\\'))
            if (part.Length == 0 || part.EndsWith(".") || part.EndsWith(" "))
                throw new ArgumentException("Choose a folder without empty names or trailing spaces and periods.");
        path = Path.GetFullPath(path);
        if (path.Length > 240 || path.Length <= 3 || File.Exists(path))
            throw new ArgumentException("Choose a valid installation folder, not a file or drive root.");

        var drive = new DriveInfo(path.Substring(0, 1));
        if (!drive.IsReady || drive.DriveType == DriveType.Network || drive.DriveType == DriveType.CDRom)
            throw new ArgumentException("Choose a writable local drive.");
        if (drive.AvailableFreeSpace < requiredBytes)
            throw new ArgumentException("There is not enough free space on this drive.");

        // Check access before leaving the dialog. Never modify an existing file.
        string parent = path;
        while (!Directory.Exists(parent))
        {
            if (File.Exists(parent) || parent == null)
                throw new ArgumentException("Choose a writable folder.");
            parent = Path.GetDirectoryName(parent);
        }
        using (FileStream probe = new FileStream(Path.Combine(parent, Path.GetRandomFileName()),
            FileMode.CreateNew, FileAccess.Write, FileShare.None, 1, FileOptions.DeleteOnClose)) { }
        return path;
    }

    [STAThread]
    private static int Main(string[] args)
    {
        try
        {
            return Show(args);
        }
        catch (Exception)
        {
            // NSIS falls back to the standard directory page on a UI startup failure.
            return 3;
        }
    }

    private static int Show(string[] args)
    {
        Window window;
        using (Stream layout = App.GetManifestResourceStream("layout"))
            window = (Window)XamlReader.Load(layout);

        double scale = Math.Min(1, Math.Min(SystemParameters.WorkArea.Width / window.Width,
                                             SystemParameters.WorkArea.Height / window.Height));
        window.Width *= scale;
        window.Height *= scale;
        ((ImageBrush)window.FindName("Logo")).ImageSource = Image("logo");
        ((Image)window.FindName("Banner")).Source = Image("banner");
        ((TextBlock)window.FindName("VersionLabel")).Text = "Version " + args[0] + "   •   Windows 64-bit";
        long bytes = long.Parse(args[1]) * 1024;
        var path = (TextBox)window.FindName("Location");
        var desktop = (CheckBox)window.FindName("Desktop");
        var error = (TextBlock)window.FindName("Problem");
        path.Text = File.ReadAllText(LocationFile, Encoding.Unicode);
        if (args[2] == "1")
        {
            desktop.IsChecked = false;
            desktop.Visibility = Visibility.Collapsed;
        }
        ((Border)window.FindName("TitleBar")).MouseLeftButtonDown += delegate {
            if (Mouse.LeftButton == MouseButtonState.Pressed) window.DragMove();
        };
        ((Button)window.FindName("Minimize")).Click += delegate { window.WindowState = WindowState.Minimized; };
        ((Button)window.FindName("CloseWindow")).Click += delegate { window.Close(); };
        ((Button)window.FindName("Browse")).Click += delegate {
            using (var picker = new Forms.FolderBrowserDialog())
            {
                picker.Description = "Choose where to install MiniVidCut";
                picker.SelectedPath = path.Text;
                if (picker.ShowDialog() == Forms.DialogResult.OK)
                {
                    string folder = picker.SelectedPath;
                    path.Text = string.Equals(Path.GetFileName(folder), "MiniVidCut", StringComparison.OrdinalIgnoreCase)
                        ? folder : Path.Combine(folder, "MiniVidCut");
                }
            }
        };
        path.TextChanged += delegate { error.Text = ""; };
        ((Button)window.FindName("Install")).Click += delegate {
            try
            {
                string folder = InstallPath(path.Text, bytes);
                File.WriteAllText(LocationFile, folder, new UnicodeEncoding(false, false));
                window.DialogResult = true;
            }
            catch (ArgumentException ex) { error.Text = ex.Message; }
            catch (UnauthorizedAccessException) { error.Text = "You do not have permission to install here. Choose another folder."; }
            catch (IOException) { error.Text = "Cannot use this location. Choose another folder."; }
            catch (NotSupportedException) { error.Text = "Choose a valid installation folder."; }
            if (error.Text.Length > 0) path.Focus();
        };
        if (window.ShowDialog() != true) return 2;
        // Only these explicit results allow setup.nsh to advance past directory selection.
        return desktop.IsChecked == true ? 20 : 21;
    }
}
