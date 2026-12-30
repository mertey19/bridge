using System;
using System.Runtime.InteropServices;
using System.Globalization;

[ComImport, Guid("BCDE0395-E52F-467C-8E3D-C4579291692E")]
class MMDeviceEnumerator
{
}
[ComImport, Guid("A95664D2-9614-4F35-A746-DE8DB63617E6"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
interface IMMDeviceEnumerator
{
    void EnumAudioEndpoints(int flow, int state, out IntPtr list);
    void GetDefaultAudioEndpoint(int flow, int role, out IMMDevice device);
}
[ComImport, Guid("D666063F-1587-4E43-81F1-B948E807363F"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
interface IMMDevice
{
    void Activate(ref Guid interfaceId, uint context, IntPtr options, [MarshalAs(UnmanagedType.IUnknown)] out object endpoint);
}
[ComImport, Guid("5CDF2C82-841E-4546-9722-0CF74078229A"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
interface IAudioEndpointVolume
{
    void RegisterControlChangeNotify(IntPtr callback);
    void UnregisterControlChangeNotify(IntPtr callback);
    void GetChannelCount(out uint channels);
    void SetMasterVolumeLevel(float decibels, ref Guid context);
    void SetMasterVolumeLevelScalar(float scalarLevel, ref Guid context);
    void GetMasterVolumeLevel(out float decibels);
    void GetMasterVolumeLevelScalar(out float scalarLevel);
    void SetChannelVolumeLevel(uint channel, float decibels, ref Guid context);
    void SetChannelVolumeLevelScalar(uint channel, float scalarLevel, ref Guid context);
    void GetChannelVolumeLevel(uint channel, out float decibels);
    void GetChannelVolumeLevelScalar(uint channel, out float scalarLevel);
    void SetMute([MarshalAs(UnmanagedType.Bool)] bool mute, ref Guid context);
    void GetMute([MarshalAs(UnmanagedType.Bool)] out bool mute);
}

class VolumeControl
{
    [STAThread]
    static int Main(string[] args)
    {
        if (args.Length != 1)
            return 2;
        try
        {
            IMMDevice device;
            ((IMMDeviceEnumerator) new MMDeviceEnumerator()).GetDefaultAudioEndpoint(0, 1, out device);
            object volumeInterface;
            var interfaceId = typeof(IAudioEndpointVolume).GUID;
            device.Activate(ref interfaceId, 23, IntPtr.Zero, out volumeInterface);
            var endpoint = (IAudioEndpointVolume)volumeInterface;
            float volumeLevel;
            bool mute;
            endpoint.GetMasterVolumeLevelScalar(out volumeLevel);
            endpoint.GetMute(out mute);
            Guid context = Guid.NewGuid();
            switch (args[0])
            {
            case "volume":
                break;
            case "louder":
                endpoint.SetMasterVolumeLevelScalar(Math.Min(volumeLevel + 0.05f, 1f), ref context);
                break;
            case "quieter":
                endpoint.SetMasterVolumeLevelScalar(Math.Max(volumeLevel - 0.05f, 0f), ref context);
                break;
            case "mute":
                endpoint.SetMute(!mute, ref context);
                break;
            default:
                return 2;
            }
            endpoint.GetMasterVolumeLevelScalar(out volumeLevel);
            endpoint.GetMute(out mute);
            Console.WriteLine("{\"volume\":" + Math.Round(volumeLevel * 100).ToString(CultureInfo.InvariantCulture) +
                              ",\"muted\":" + (mute ? "true" : "false") + "}");
            return 0;
        }
        catch
        {
            return 1;
        }
    }
}
