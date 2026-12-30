using System;
using System.Runtime.InteropServices;
using System.Threading;
class SystemMetrics
{
    [StructLayout(LayoutKind.Sequential)]
    struct MemoryStatus
    {
        public uint size, percent;
        public ulong total, free, page, freePage, virtualBytes, freeVirtualBytes, extended;
    }
    [DllImport("kernel32.dll")]
    static extern bool GlobalMemoryStatusEx(ref MemoryStatus stats);
    [DllImport("kernel32.dll")]
    static extern bool GetSystemTimes(out long idle, out long kernel, out long user);
    static int Main()
    {
        long idleStart, kernelStart, userStart, idleEnd, kernelEnd, userEnd;
        Console.WriteLine("ready");
        Console.ReadLine();
        if (!GetSystemTimes(out idleStart, out kernelStart, out userStart))
            return 1;
        Thread.Sleep(500);
        if (!GetSystemTimes(out idleEnd, out kernelEnd, out userEnd))
            return 1;
        MemoryStatus memory = new MemoryStatus { size = (uint)Marshal.SizeOf(typeof(MemoryStatus)) };
        if (!GlobalMemoryStatusEx(ref memory))
            return 1;
        Console.WriteLine((100 * (1.0 - (double)(idleEnd - idleStart) / (kernelEnd - kernelStart + userEnd - userStart)))
                              .ToString(System.Globalization.CultureInfo.InvariantCulture));
        Console.WriteLine(memory.total - memory.free);
        var volume = new System.IO.DriveInfo(System.IO.Path.GetPathRoot(Environment.CurrentDirectory));
        Console.WriteLine(volume.TotalSize - volume.TotalFreeSpace);
        Console.WriteLine(volume.TotalSize);
        return 0;
    }
}
