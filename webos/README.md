# Paint.RS in WebOS

The Graphics menu launches the upstream Rust editor. Its File menu uses the active WebOS workspace for opening and saving images. A layered Paint.NET document uses the .pdn extension. Anonymous files live in the current browser workspace. A signed-in account uses its server Files. Each file handle carries the revision it opened, so conflicting updates are reported by Files.

Build the browser app in a clean checkout with the upstream toolchain and `tools/web-dist.sh`. Then run `python3 webos/package.py /path/to/new-output`. This preserves the native binaries, moves the inline loader scripts into same-origin files, and records the source revision and asset hashes. Pass that output to the WebOS viewer builder using `--paint-rs-site` with the normal release arguments.
