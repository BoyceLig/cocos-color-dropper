using System;
using System.Drawing;
using System.Runtime.InteropServices;
using System.Windows.Forms;

sealed class DesktopPicker : Form
{
    [DllImport("user32.dll")] static extern bool SetProcessDpiAwarenessContext(IntPtr context);
    [DllImport("user32.dll")] static extern IntPtr CreateCursor(IntPtr instance, int x, int y, int width, int height, byte[] andMask, byte[] xorMask);
    [DllImport("user32.dll")] static extern bool DestroyCursor(IntPtr cursor);
    [DllImport("user32.dll")] static extern IntPtr GetDC(IntPtr window);
    [DllImport("user32.dll")] static extern int ReleaseDC(IntPtr window, IntPtr dc);
    [DllImport("gdi32.dll")] static extern uint GetPixel(IntPtr dc, int x, int y);
    [DllImport("dwmapi.dll")] static extern int DwmFlush();

    readonly IntPtr pipette;
    bool ready;
    string result;
    readonly Timer timeout = new Timer { Interval = 120000 };

    DesktopPicker()
    {
        FormBorderStyle = FormBorderStyle.None;
        StartPosition = FormStartPosition.Manual;
        Bounds = SystemInformation.VirtualScreen;
        ShowInTaskbar = false;
        TopMost = true;
        BackColor = Color.Black;
        Opacity = 1.0 / 255;
        byte[] andMask = new byte[128], xorMask = new byte[128];
        // A diagonal pipette. The bottom-left tip is the sampling hotspot.
        Point[] outline = {
            new Point(4, 27), new Point(5, 21), new Point(15, 11),
            new Point(13, 9), new Point(15, 7), new Point(17, 9),
            new Point(21, 5), new Point(24, 5), new Point(27, 8),
            new Point(27, 11), new Point(23, 15), new Point(25, 17),
            new Point(23, 19), new Point(21, 17), new Point(11, 27),
            new Point(4, 28)
        };
        using (Bitmap image = new Bitmap(32, 32))
        using (Graphics graphics = Graphics.FromImage(image))
        {
            graphics.FillPolygon(Brushes.White, outline);
            graphics.DrawPolygon(Pens.Black, outline);
            graphics.DrawLine(Pens.Black, 16, 10, 22, 16);
            for (int y = 0; y < 32; y++)
                for (int x = 0; x < 32; x++)
                {
                    Color pixel = image.GetPixel(x, y);
                    int i = y * 4 + x / 8;
                    byte bit = (byte)(128 >> (x % 8));
                    if (pixel.A == 0) andMask[i] |= bit;
                    else if (pixel.R > 127) xorMask[i] |= bit;
                }
        }
        pipette = CreateCursor(IntPtr.Zero, 4, 28, 32, 32, andMask, xorMask);
        if (pipette == IntPtr.Zero) throw new InvalidOperationException("Cursor creation failed");
        Cursor = new Cursor(pipette);
        timeout.Tick += delegate { Close(); };
    }

    protected override void OnShown(EventArgs e)
    {
        base.OnShown(e);
        Activate();
        Cursor.Current = Cursor;
        ready = true;
        timeout.Start();
    }

    protected override void OnDeactivate(EventArgs e)
    {
        base.OnDeactivate(e);
        if (ready) Close();
    }

    protected override void OnKeyDown(KeyEventArgs e)
    {
        if (e.KeyCode == Keys.Escape) Close();
        base.OnKeyDown(e);
    }

    protected override void OnMouseUp(MouseEventArgs e)
    {
        base.OnMouseUp(e);
        if (e.Button == MouseButtons.Right) { Close(); return; }
        if (e.Button != MouseButtons.Left) return;
        Point point = PointToScreen(e.Location);
        ready = false;
        Hide();
        DwmFlush();
        IntPtr dc = GetDC(IntPtr.Zero);
        try
        {
            uint rgb = GetPixel(dc, point.X, point.Y);
            if (rgb == uint.MaxValue) Environment.ExitCode = 1;
            else result = String.Format("#{0:X2}{1:X2}{2:X2}", rgb & 255, (rgb >> 8) & 255, (rgb >> 16) & 255);
        }
        finally { ReleaseDC(IntPtr.Zero, dc); Close(); }
    }

    [STAThread]
    static void Main()
    {
        SetProcessDpiAwarenessContext(new IntPtr(-4));
        using (DesktopPicker picker = new DesktopPicker())
        {
            Application.Run(picker);
            picker.timeout.Dispose();
            DestroyCursor(picker.pipette);
            if (picker.result != null) Console.WriteLine(picker.result);
        }
    }
}
