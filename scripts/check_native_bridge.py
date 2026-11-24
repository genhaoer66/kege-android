"""Compile the isolated network bridge without putting it in the preview APK."""
import os
from pathlib import Path
import shutil
import subprocess


ROOT = Path(__file__).resolve().parents[1]


def main():
    sdk = Path(os.environ["ANDROID_HOME"])
    jdk = Path(os.environ["JAVA_HOME"]) / "bin"
    suffix = ".exe" if os.name == "nt" else ""
    javac = jdk / ("javac" + suffix)
    platform = sdk / "platforms" / "android-34" / "android.jar"
    sources = sorted((ROOT / "android/network/src").rglob("*.java"))
    output = ROOT / "build/native-bridge"
    if not javac.is_file() or not platform.is_file() or not sources:
        raise SystemExit("JDK 17, Android API 34 and isolated bridge source are required")
    if output.exists():
        if output.resolve().parent != (ROOT / "build").resolve():
            raise SystemExit("Refusing to clean an external bridge output")
        shutil.rmtree(output)
    output.mkdir(parents=True)
    subprocess.run([str(javac), "--release", "8", "-encoding", "UTF-8",
                    "-classpath", str(platform), "-d", str(output), *[str(source) for source in sources]], check=True)
    class_file = output / "com/kege/snut/NativeBridge.class"
    if not class_file.is_file():
        raise SystemExit("NativeBridge.class was not produced")
    print("PASS isolated NativeBridge javac/API 34 compile")


if __name__ == "__main__":
    main()
