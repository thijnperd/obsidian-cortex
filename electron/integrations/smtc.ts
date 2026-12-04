import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import type { SmtcMediaState } from '../../src/types/ipc';

const execFileAsync = promisify(execFile);

const SMTC_SCRIPT = `
$ErrorActionPreference = 'SilentlyContinue'
Add-Type -AssemblyName System.Runtime.WindowsRuntime
$asTaskGeneric = ([System.WindowsRuntimeSystemExtensions].GetMethods() | Where-Object { $_.Name -eq 'AsTask' -and $_.GetParameters().Count -eq 1 -and $_.GetParameters()[0].ParameterType.Name -eq 'IAsyncOperation\`1' })[0]
Function Await($WinRtTask, $ResultType) {
  $asTask = $asTaskGeneric.MakeGenericMethod($ResultType)
  $netTask = $asTask.Invoke($null, @($WinRtTask))
  $netTask.Wait(-1) | Out-Null
  $netTask.Result
}
[Windows.Media.Control.GlobalSystemMediaTransportControlsSessionManager,Windows.Media.Control,ContentType=WindowsRuntime] | Out-Null
$mgr = Await ([Windows.Media.Control.GlobalSystemMediaTransportControlsSessionManager]::RequestAsync()) ([Windows.Media.Control.GlobalSystemMediaTransportControlsSessionManager])
if (-not $mgr) { Write-Output '{"available":false}'; exit 0 }
$session = $mgr.GetCurrentSession()
if (-not $session) { Write-Output '{"available":false}'; exit 0 }
__ACTION__
$info = Await ($session.TryGetMediaPropertiesAsync()) ([Windows.Media.Control.GlobalSystemMediaTransportControlsSessionMediaProperties])
$pb = $session.GetPlaybackInfo()
$tl = $session.GetTimelineProperties()
$status = if ($pb) { $pb.PlaybackStatus.ToString() } else { 'Stopped' }
$pos = if ($tl) { [math]::Round($tl.Position.TotalSeconds) } else { 0 }
$dur = if ($tl) { [math]::Round($tl.EndTime.TotalSeconds) } else { 0 }
$obj = @{
  available = $true
  title = if ($info.Title) { $info.Title } else { 'No track title' }
  artist = if ($info.Artist) { $info.Artist } else { 'Unknown artist' }
  album = if ($info.AlbumTitle) { $info.AlbumTitle } else { '' }
  status = $status
  positionSec = $pos
  durationSec = $dur
}
$obj | ConvertTo-Json -Compress
`;

const FALLBACK_MEDIA: SmtcMediaState = {
  available: false,
  title: 'No active media',
  artist: 'Play audio in Spotify, Chrome, or Windows Media Player',
  album: '',
  status: 'Stopped',
  positionSec: 0,
  durationSec: 0,
};

async function runSmtc(actionSnippet: string): Promise<SmtcMediaState> {
  if (process.platform !== 'win32') return FALLBACK_MEDIA;
  const script = SMTC_SCRIPT.replace('__ACTION__', actionSnippet);
  const encoded = Buffer.from(script, 'utf16le').toString('base64');
  try {
    const { stdout } = await execFileAsync(
      'powershell.exe',
      ['-NoProfile', '-NonInteractive', '-EncodedCommand', encoded],
      { timeout: 3500, windowsHide: true },
    );
    const trimmed = stdout.trim();
    if (!trimmed) return FALLBACK_MEDIA;
    const parsed = JSON.parse(trimmed) as Partial<SmtcMediaState>;
    if (!parsed.available) return FALLBACK_MEDIA;
    return {
      available: true,
      title: parsed.title || 'Unknown track',
      artist: parsed.artist || 'Unknown artist',
      album: parsed.album || '',
      status: (parsed.status as SmtcMediaState['status']) || 'Paused',
      positionSec: Number(parsed.positionSec ?? 0),
      durationSec: Number(parsed.durationSec ?? 0),
    };
  } catch {
    return FALLBACK_MEDIA;
  }
}

export async function getWindowsMediaState(): Promise<SmtcMediaState> {
  return runSmtc('');
}

export async function controlWindowsMedia(
  action: 'play-pause' | 'next' | 'previous',
): Promise<SmtcMediaState> {
  let snippet = '';
  if (action === 'play-pause') {
    snippet = '$null = $session.TryTogglePlayPauseAsync(); Start-Sleep -Milliseconds 120';
  } else if (action === 'next') {
    snippet = '$null = $session.TrySkipNextAsync(); Start-Sleep -Milliseconds 120';
  } else if (action === 'previous') {
    snippet = '$null = $session.TrySkipPreviousAsync(); Start-Sleep -Milliseconds 120';
  }
  return runSmtc(snippet);
}
