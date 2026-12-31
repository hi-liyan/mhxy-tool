//! Windows 原生 OCR 兜底模块（供慈心渡鬼 HUD 坐标与抓鬼任务识别回退使用）。

#[cfg(target_os = "windows")]
const CREATE_NO_WINDOW: u32 = 0x0800_0000;

/// 调用 Windows 10/11 原生 Windows.Media.Ocr 识别裁剪图中的文字。
#[tauri::command]
pub async fn cixin_ocr_hud(image_base64: String) -> Result<String, String> {
    if image_base64.trim().is_empty() {
        return Ok(String::new());
    }
    #[cfg(target_os = "windows")]
    {
        let b64 = image_base64.trim().to_string();
        let output = tokio::task::spawn_blocking(move || {
            use std::io::Write;
            use std::os::windows::process::CommandExt;
            use std::process::Stdio;
            let script = concat!(
                "Add-Type -AssemblyName System.Runtime.WindowsRuntime;",
                "$asTaskGeneric = ([System.WindowsRuntimeSystemExtensions].GetMethods() | Where-Object { $_.Name -eq 'AsTask' -and $_.GetParameters().Count -eq 1 -and $_.GetParameters()[0].ParameterType.Name -eq 'IAsyncOperation`1' })[0];",
                "function Await($t, $rt) { $m = $asTaskGeneric.MakeGenericMethod($rt); $nt = $m.Invoke($null, @($t)); $nt.Wait(-1) | Out-Null; $nt.Result };",
                "[void][Windows.Media.Ocr.OcrEngine, Windows.Foundation, ContentType=WindowsRuntime];",
                "[void][Windows.Graphics.Imaging.BitmapDecoder, Windows.Foundation, ContentType=WindowsRuntime];",
                "[void][Windows.Graphics.Imaging.SoftwareBitmap, Windows.Foundation, ContentType=WindowsRuntime];",
                "[void][Windows.Storage.Streams.InMemoryRandomAccessStream, Windows.Foundation, ContentType=WindowsRuntime];",
                "[void][Windows.Storage.Streams.DataWriter, Windows.Foundation, ContentType=WindowsRuntime];",
                "[void][Windows.Globalization.Language, Windows.Foundation, ContentType=WindowsRuntime];",
                "$b64 = [Console]::In.ReadToEnd().Trim();",
                "if (-not $b64) { exit 0 };",
                "$lang = [Windows.Globalization.Language]::new('zh-Hans-CN');",
                "$ocr = [Windows.Media.Ocr.OcrEngine]::TryCreateFromLanguage($lang);",
                "if (-not $ocr) { $ocr = [Windows.Media.Ocr.OcrEngine]::TryCreateFromUserProfileLanguages() };",
                "if (-not $ocr) { exit 0 };",
                "$bytes = [Convert]::FromBase64String($b64);",
                "$ras = [Windows.Storage.Streams.InMemoryRandomAccessStream]::new();",
                "$w = [Windows.Storage.Streams.DataWriter]::new($ras);",
                "$w.WriteBytes($bytes);",
                "[void](Await ($w.StoreAsync()) ([uint32]));",
                "$ras.Seek(0);",
                "$dec = Await ([Windows.Graphics.Imaging.BitmapDecoder]::CreateAsync($ras)) ([Windows.Graphics.Imaging.BitmapDecoder]);",
                "$sb = Await ($dec.GetSoftwareBitmapAsync()) ([Windows.Graphics.Imaging.SoftwareBitmap]);",
                "$res = Await ($ocr.RecognizeAsync($sb)) ([Windows.Media.Ocr.OcrResult]);",
                "$sb.Dispose(); $ras.Dispose();",
                "[Console]::Out.Write($res.Text)"
            );
            let mut child = std::process::Command::new("powershell")
                .args(["-NoProfile", "-Command", script])
                .creation_flags(CREATE_NO_WINDOW)
                .stdin(Stdio::piped())
                .stdout(Stdio::piped())
                .stderr(Stdio::piped())
                .spawn()?;
            if let Some(mut stdin) = child.stdin.take() {
                let _ = stdin.write_all(b64.as_bytes());
            }
            child.wait_with_output()
        })
        .await
        .map_err(|e| format!("OCR 线程执行失败: {e}"))?
        .map_err(|e| format!("调用 Windows OCR 失败: {e}"))?;

        Ok(String::from_utf8_lossy(&output.stdout).trim().to_string())
    }
    #[cfg(not(target_os = "windows"))]
    {
        let _ = image_base64;
        Ok(String::new())
    }
}
