using System;
using System.Runtime.InteropServices;
using System.Threading;
class Metrics
{
    [StructLayout(LayoutKind.Sequential)]
    struct M
    {
        public uint size, percent;
        public ulong total, free, page, freePage, virt, freeVirt, extended;
    }
    [DllImport("kernel32.dll")]
    static extern bool GlobalMemoryStatusEx(ref M stats);
    [DllImport("kernel32.dll")]
    static extern bool GetSystemTimes(out long idle, out long kernel, out long user);
    static int Main()
    {
        long i, k, u, i2, k2, u2;
        Console.WriteLine("ready");
        Console.ReadLine();
        if (!GetSystemTimes(out i, out k, out u))
            return 1;
        Thread.Sleep(500);
        if (!GetSystemTimes(out i2, out k2, out u2))
            return 1;
        M mem = new M { size = (uint)Marshal.SizeOf(typeof(M)) };
        if (!GlobalMemoryStatusEx(ref mem))
            return 1;
        Console.WriteLine((100 * (1.0 - (double)(i2 - i) / (k2 - k + u2 - u)))
                              .ToString(System.Globalization.CultureInfo.InvariantCulture));
        Console.WriteLine(mem.total - mem.free);
        var volume = new System.IO.DriveInfo(System.IO.Path.GetPathRoot(Environment.CurrentDirectory));
        Console.WriteLine(volume.TotalSize - volume.TotalFreeSpace);
        Console.WriteLine(volume.TotalSize);
        return 0;
    }
}
