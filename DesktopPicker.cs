using System;
using System.ComponentModel;
using System.Diagnostics;
using System.Drawing;
using System.Drawing.Drawing2D;
using System.Drawing.Imaging;
using System.Runtime.InteropServices;
using System.Windows.Forms;

sealed class DesktopPicker : Form
{
    const int WH_KEYBOARD_LL = 13;
    const int WH_MOUSE_LL = 14;
    const int WM_KEYDOWN = 0x0100;
    const int WM_KEYUP = 0x0101;
    const int WM_SYSKEYDOWN = 0x0104;
    const int WM_SYSKEYUP = 0x0105;
    const int WM_LBUTTONDOWN = 0x0201;
    const int WM_LBUTTONUP = 0x0202;
    const int WM_RBUTTONDOWN = 0x0204;
    const int WM_RBUTTONUP = 0x0205;
    const int VK_ESCAPE = 0x1B;
    const int SampleRadius = 8;
    const int SampleSize = SampleRadius * 2 + 1;
    const int LensDiameter = 112;
    const int LensGap = 24;

    [StructLayout(LayoutKind.Sequential)]
    struct NativePoint { public int X; public int Y; }
    [StructLayout(LayoutKind.Sequential)]
    struct MouseHookData { public NativePoint Point; public uint MouseData; public uint Flags; public uint Time; public IntPtr ExtraInfo; }
    [StructLayout(LayoutKind.Sequential)]
    struct KeyboardHookData { public uint VirtualKey; public uint ScanCode; public uint Flags; public uint Time; public IntPtr ExtraInfo; }

    delegate IntPtr HookProc(int code, IntPtr wParam, IntPtr lParam);

    [DllImport("user32.dll", SetLastError = true)] static extern bool SetProcessDpiAwarenessContext(IntPtr context);
    [DllImport("user32.dll", SetLastError = true)] static extern IntPtr SetWindowsHookEx(int idHook, HookProc callback, IntPtr module, uint threadId);
    [DllImport("user32.dll", SetLastError = true)] static extern bool UnhookWindowsHookEx(IntPtr hook);
    [DllImport("user32.dll")] static extern IntPtr CallNextHookEx(IntPtr hook, int code, IntPtr wParam, IntPtr lParam);
    [DllImport("kernel32.dll", CharSet = CharSet.Auto)] static extern IntPtr GetModuleHandle(string moduleName);
    [DllImport("user32.dll")] static extern IntPtr GetDC(IntPtr window);
    [DllImport("user32.dll")] static extern int ReleaseDC(IntPtr window, IntPtr dc);
    [DllImport("gdi32.dll")] static extern uint GetPixel(IntPtr dc, int x, int y);
    [DllImport("dwmapi.dll")] static extern int DwmFlush();

    static readonly HookProc mouseCallback = MouseHookCallback;
    static readonly HookProc keyboardCallback = KeyboardHookCallback;
    static DesktopPicker activePicker;

    readonly Timer timeout = new Timer { Interval = 120000 };
    readonly Timer previewTimer = new Timer { Interval = 25 };
    readonly Bitmap preview = new Bitmap(SampleSize, SampleSize, PixelFormat.Format24bppRgb);
    IntPtr mouseHook;
    IntPtr keyboardHook;
    bool ready;
    bool leftPressed;
    bool rightPressed;
    bool updatingPreview;
    bool previewReady;
    string result;
    PipetteCursor pipette;

    sealed class PipetteCursor : IDisposable
    {
        static readonly int[] cursorIds = { 32512, 32513, 32514, 32515, 32516, 32642, 32643, 32644, 32645, 32646, 32648, 32649, 32650, 32651 };

        [DllImport("user32.dll")] static extern IntPtr CreateCursor(IntPtr instance, int x, int y, int width, int height, byte[] andMask, byte[] xorMask);
        [DllImport("user32.dll")] static extern bool DestroyCursor(IntPtr cursor);
        [DllImport("user32.dll")] static extern IntPtr CopyIcon(IntPtr cursor);
        [DllImport("user32.dll")] static extern IntPtr LoadCursor(IntPtr instance, IntPtr name);
        [DllImport("user32.dll", SetLastError = true)] static extern bool SetSystemCursor(IntPtr cursor, uint id);
        [DllImport("user32.dll")] static extern IntPtr SetCursor(IntPtr cursor);

        System.Threading.EventWaitHandle restore;
        Process guard;
        IntPtr handle;
        bool disposed;

        public PipetteCursor()
        {
            try
            {
                string signal = "Local\\CocosColorDropper-" + Guid.NewGuid().ToString("N");
                restore = new System.Threading.EventWaitHandle(false, System.Threading.EventResetMode.ManualReset, signal);
                guard = Process.Start(new ProcessStartInfo(typeof(DesktopPicker).Assembly.Location,
                    "--restore-cursors " + Process.GetCurrentProcess().Id + " " + signal)
                {
                    UseShellExecute = false,
                    CreateNoWindow = true,
                    RedirectStandardOutput = true
                });
                var ready = guard.StandardOutput.ReadLineAsync();
                if (!ready.Wait(3000))
                    throw new InvalidOperationException("Cursor restoration guard did not start");
                if (ready.Result == "busy") throw new InvalidOperationException("已有取色操作");
                if (ready.Result != "ready")
                    throw new InvalidOperationException("Cursor restoration guard did not start");

                byte[] andMask = new byte[128], xorMask = new byte[128];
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
                            int index = y * 4 + x / 8;
                            byte bit = (byte)(128 >> (x % 8));
                            if (pixel.A == 0) andMask[index] |= bit;
                            else if (pixel.R > 127) xorMask[index] |= bit;
                        }
                }
                // The bottom-left tip is the screen pixel sampled by the picker.
                handle = CreateCursor(IntPtr.Zero, 4, 28, 32, 32, andMask, xorMask);
                if (handle == IntPtr.Zero) throw new Win32Exception();
                foreach (int id in cursorIds)
                {
                    IntPtr copy = CopyIcon(handle);
                    if (copy == IntPtr.Zero) throw new Win32Exception();
                    if (!SetSystemCursor(copy, (uint)id)) throw new Win32Exception();
                }
                SetCursor(handle);
            }
            catch { Dispose(); throw; }
        }

        public void Dispose()
        {
            if (disposed) return;
            disposed = true;
            if (restore != null) restore.Set();
            if (guard != null)
            {
                guard.WaitForExit(3000);
                guard.Dispose();
            }
            if (restore != null) restore.Dispose();
            if (handle != IntPtr.Zero) DestroyCursor(handle);
        }

        public static void RestoreWhenParentExits(int parentId, string signal)
        {
            using (var cursorLock = new System.Threading.Mutex(false, "Local\\CocosColorDropper-Cursors"))
            {
                bool acquired;
                try { acquired = cursorLock.WaitOne(0); }
                catch (System.Threading.AbandonedMutexException) { acquired = true; }
                if (!acquired)
                {
                    Console.WriteLine("busy");
                    Console.Out.Flush();
                    return;
                }
                IntPtr[] originals = new IntPtr[cursorIds.Length];
                try
                {
                    for (int index = 0; index < cursorIds.Length; index++)
                    {
                        originals[index] = CopyIcon(LoadCursor(IntPtr.Zero, new IntPtr(cursorIds[index])));
                        if (originals[index] == IntPtr.Zero) throw new Win32Exception();
                    }
                    using (Process parent = Process.GetProcessById(parentId))
                    using (var finished = System.Threading.EventWaitHandle.OpenExisting(signal))
                    using (var exited = new System.Threading.ManualResetEvent(false))
                    {
                        exited.SafeWaitHandle = new Microsoft.Win32.SafeHandles.SafeWaitHandle(parent.Handle, false);
                        Console.WriteLine("ready");
                        Console.Out.Flush();
                        System.Threading.WaitHandle.WaitAny(new System.Threading.WaitHandle[] { finished, exited });
                    }
                }
                finally
                {
                    // A separate process also restores the exact original cursors after a crash or forced cancellation.
                    for (int index = 0; index < originals.Length; index++)
                        if (originals[index] != IntPtr.Zero) SetSystemCursor(originals[index], (uint)cursorIds[index]);
                    cursorLock.ReleaseMutex();
                }
            }
        }
    }

    DesktopPicker()
    {
        Text = "Color Dropper";
        AutoScaleMode = AutoScaleMode.None;
        FormBorderStyle = FormBorderStyle.None;
        StartPosition = FormStartPosition.Manual;
        Point point = Cursor.Position;
        Bounds = GetLensBounds(point, Screen.FromPoint(point).Bounds);
        ShowInTaskbar = false;
        TopMost = true;
        BackColor = Color.Black;
        DoubleBuffered = true;
        using (GraphicsPath circle = new GraphicsPath())
        {
            circle.AddEllipse(0, 0, LensDiameter, LensDiameter);
            Region = new Region(circle);
        }
        timeout.Tick += delegate { RequestFinish(null); };
        previewTimer.Tick += delegate { UpdatePreview(); };
    }

    protected override bool ShowWithoutActivation { get { return true; } }

    protected override CreateParams CreateParams
    {
        get
        {
            CreateParams parameters = base.CreateParams;
            parameters.ExStyle |= 0x00000080 | 0x08000000 | 0x00000020;
            return parameters;
        }
    }

    protected override void OnShown(EventArgs e)
    {
        base.OnShown(e);
        activePicker = this;
        IntPtr module = GetModuleHandle(null);
        mouseHook = SetWindowsHookEx(WH_MOUSE_LL, mouseCallback, module, 0);
        keyboardHook = SetWindowsHookEx(WH_KEYBOARD_LL, keyboardCallback, module, 0);
        if (mouseHook == IntPtr.Zero || keyboardHook == IntPtr.Zero)
        {
            Environment.ExitCode = 1;
            Close();
            return;
        }
        try { pipette = new PipetteCursor(); }
        catch (Exception error)
        {
            Console.Error.WriteLine(error.Message);
            Environment.ExitCode = 1;
            Close();
            return;
        }
        ready = true;
        timeout.Start();
        previewTimer.Start();
        UpdatePreview();
    }

    static IntPtr MouseHookCallback(int code, IntPtr wParam, IntPtr lParam)
    {
        DesktopPicker picker = activePicker;
        if (code >= 0 && picker != null)
        {
            int message = wParam.ToInt32();
            if (message == WM_LBUTTONDOWN || message == WM_LBUTTONUP ||
                message == WM_RBUTTONDOWN || message == WM_RBUTTONUP)
            {
                if (message == WM_LBUTTONDOWN) picker.leftPressed = true;
                else if (message == WM_RBUTTONDOWN) picker.rightPressed = true;
                else if (message == WM_LBUTTONUP && picker.leftPressed)
                {
                    picker.leftPressed = false;
                    MouseHookData data = (MouseHookData)Marshal.PtrToStructure(lParam, typeof(MouseHookData));
                    picker.RequestFinish(new Point(data.Point.X, data.Point.Y));
                }
                else if (message == WM_RBUTTONUP && picker.rightPressed)
                {
                    picker.rightPressed = false;
                    picker.RequestFinish(null);
                }
                return new IntPtr(1);
            }
        }
        return CallNextHookEx(picker == null ? IntPtr.Zero : picker.mouseHook, code, wParam, lParam);
    }

    static IntPtr KeyboardHookCallback(int code, IntPtr wParam, IntPtr lParam)
    {
        DesktopPicker picker = activePicker;
        int message = wParam.ToInt32();
        if (code >= 0 && picker != null &&
            (message == WM_KEYDOWN || message == WM_SYSKEYDOWN ||
             message == WM_KEYUP || message == WM_SYSKEYUP))
        {
            KeyboardHookData data = (KeyboardHookData)Marshal.PtrToStructure(lParam, typeof(KeyboardHookData));
            if (data.VirtualKey == VK_ESCAPE)
            {
                if (message == WM_KEYDOWN || message == WM_SYSKEYDOWN) picker.RequestFinish(null);
                return new IntPtr(1);
            }
        }
        return CallNextHookEx(picker == null ? IntPtr.Zero : picker.keyboardHook, code, wParam, lParam);
    }

    static Rectangle GetLensBounds(Point point, Rectangle screen)
    {
        int x = point.X + LensGap;
        int y = point.Y + LensGap;
        if (x + LensDiameter > screen.Right) x = point.X - LensGap - LensDiameter;
        if (y + LensDiameter > screen.Bottom) y = point.Y - LensGap - LensDiameter;
        x = Math.Max(screen.Left, Math.Min(x, screen.Right - LensDiameter));
        y = Math.Max(screen.Top, Math.Min(y, screen.Bottom - LensDiameter));
        return new Rectangle(x, y, LensDiameter, LensDiameter);
    }

    void UpdatePreview()
    {
        if (!ready || updatingPreview || IsDisposed) return;
        updatingPreview = true;
        try
        {
            Point point = Cursor.Position;
            Rectangle lens = GetLensBounds(point, Screen.FromPoint(point).Bounds);
            if (Bounds != lens)
            {
                Bounds = lens;
                // Wait for the old lens position to leave the desktop before sampling.
                DwmFlush();
            }
            if (!ready) return;
            CaptureSample(point);
            previewReady = true;
            Invalidate();
        }
        catch (ExternalException) { /* 桌面布局变化时等待下一帧 */ }
        finally { updatingPreview = false; }
    }

    void CaptureSample(Point center)
    {
        using (Graphics graphics = Graphics.FromImage(preview))
        {
            graphics.Clear(Color.Black);
            Rectangle source = new Rectangle(center.X - SampleRadius, center.Y - SampleRadius, SampleSize, SampleSize);
            foreach (Screen screen in Screen.AllScreens)
            {
                Rectangle visible = Rectangle.Intersect(source, screen.Bounds);
                if (!visible.IsEmpty)
                {
                    graphics.CopyFromScreen(visible.Location,
                        new Point(visible.Left - source.Left, visible.Top - source.Top),
                        visible.Size, CopyPixelOperation.SourceCopy);
                }
            }
        }
    }

    protected override void OnPaint(PaintEventArgs e)
    {
        base.OnPaint(e);
        if (!previewReady) return;
        Graphics graphics = e.Graphics;
        graphics.InterpolationMode = InterpolationMode.NearestNeighbor;
        graphics.PixelOffsetMode = PixelOffsetMode.Half;
        graphics.DrawImage(preview, new Rectangle(0, 0, LensDiameter, LensDiameter));
        graphics.SmoothingMode = SmoothingMode.AntiAlias;
        using (Pen outline = new Pen(Color.Red, 2.0f))
            graphics.DrawEllipse(outline, 1, 1, LensDiameter - 2, LensDiameter - 2);
        int center = LensDiameter / 2;
        using (Brush dot = new SolidBrush(Color.White))
            graphics.FillEllipse(dot, center - 3, center - 3, 6, 6);
        using (Pen dotOutline = new Pen(Color.Red, 1.0f))
            graphics.DrawEllipse(dotOutline, center - 3, center - 3, 6, 6);
    }

    void RequestFinish(Point? point)
    {
        if (!ready) return;
        ready = false;
        previewTimer.Stop();
        // Keep screen capture and form disposal outside the low-level hook callback.
        BeginInvoke(new MethodInvoker(delegate { Finish(point); }));
    }

    void Finish(Point? point)
    {
        try
        {
            if (point.HasValue)
            {
                Hide();
                DwmFlush();
                IntPtr dc = GetDC(IntPtr.Zero);
                if (dc == IntPtr.Zero) Environment.ExitCode = 1;
                else
                {
                    try
                    {
                        uint rgb = GetPixel(dc, point.Value.X, point.Value.Y);
                        if (rgb == uint.MaxValue) Environment.ExitCode = 1;
                        else result = String.Format("#{0:X2}{1:X2}{2:X2}", rgb & 255, (rgb >> 8) & 255, (rgb >> 16) & 255);
                    }
                    finally { ReleaseDC(IntPtr.Zero, dc); }
                }
            }
        }
        finally { Close(); }
    }

    protected override void OnFormClosed(FormClosedEventArgs e)
    {
        ready = false;
        previewTimer.Stop();
        timeout.Stop();
        if (mouseHook != IntPtr.Zero) { UnhookWindowsHookEx(mouseHook); mouseHook = IntPtr.Zero; }
        if (keyboardHook != IntPtr.Zero) { UnhookWindowsHookEx(keyboardHook); keyboardHook = IntPtr.Zero; }
        activePicker = null;
        if (pipette != null) pipette.Dispose();
        base.OnFormClosed(e);
    }

    protected override void Dispose(bool disposing)
    {
        if (disposing)
        {
            if (pipette != null) pipette.Dispose();
            timeout.Dispose();
            previewTimer.Dispose();
            preview.Dispose();
        }
        base.Dispose(disposing);
    }

    [STAThread]
    static void Main(string[] args)
    {
        if (args.Length == 3 && args[0] == "--restore-cursors")
        {
            try { PipetteCursor.RestoreWhenParentExits(Int32.Parse(args[1]), args[2]); }
            catch (Exception error)
            {
                Console.Error.WriteLine(error.Message);
                Environment.ExitCode = 1;
            }
            return;
        }
        SetProcessDpiAwarenessContext(new IntPtr(-4));
        using (DesktopPicker picker = new DesktopPicker())
        {
            Application.Run(picker);
            if (picker.result != null) Console.WriteLine(picker.result);
        }
    }
}
