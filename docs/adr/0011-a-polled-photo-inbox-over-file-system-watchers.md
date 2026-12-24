# ADR-0011: A polled photo inbox, over file-system watchers

Dec 24, 2026 · Ethan

## Status

Accepted

## Context

My wife saves a photo from Lightroom on the web with her browser, into a folder on the host: the inbox. The server runs in a container, which sees that folder through Docker Desktop's share of a Windows folder now. On the NAS, later, the inbox is a network share. Nobody tells the server that a photo has come, so it has to find out by itself.

The usual way is to have the file system tell it, and two pages say that it can't be counted on here. Docker's [best practices for WSL](https://docs.docker.com/desktop/features/wsl/best-practices/) say that Linux containers get file change events only for files kept in the Linux file system. [Node's page on fs.watch](https://nodejs.org/api/fs.html) says, under Caveats, that watching is unreliable, and in some cases impossible, on network file systems and on the host's file system under Docker.

A file that's there may also not be whole yet. A browser keeps an unfinished download under another name, such as .crdownload or .part, and Firefox holds the final name with an empty file meanwhile.

## Decision

The server looks into the inbox itself, every minute:

- **The scan is a job** (src/server/jobs.ts). It runs as the server starts, and again a minute after each run has ended, so it never overlaps itself (SRV-10).
- **A JPG is taken once two scans in a row find it with one size and one time.** Any other file, and an empty JPG, may be a download that's still going on, so it's left alone while it changes and for 60 more scans, an hour. After that it's a file that can't be used.
- **Every file goes through the failed folder.** It's moved there before anything reads it, and deleted from there once it's a photo. A file that brings the whole server down would otherwise do it again at every start, because Docker starts the server again and the file would still be in the inbox. A file that can't be used stays there, with the reason in a file beside it, and not only in the log, because every deploy starts an empty one.
- **sharp makes the pictures, and ExifTool reads the text**: the date taken, the camera and its settings, and the keywords.
- **The originals are kept**, so that the pictures can be made again without saving every photo from Lightroom once more.

## Alternatives considered

**fs.watch, or chokidar**, which is built on it. The pages above rule both out for the folders that we have.

**chokidar's own polling.** It's this scan, with a dependency (GEN-9).

**Uploading in the app as the only way.** It asks more of my wife, who would save each photo and then find it again in HomeHub. It comes in build-plan step 5.5, as the backup for when she's on another computer.

**exifr**, to read the text. Its last release is from August 2021, and GEN-9 asks for one in the last year.

**exifreader.** It's under the MPL-2.0, which GEN-9 doesn't take.

**sharp alone.** It hands over the EXIF, IPTC and XMP blocks unread.

## Consequences

- **A photo is added up to two minutes after it's saved**, at the second scan that sees it.
- **The inbox and the failed folder have to be on one file system**, because a file moves between them with a rename. compose.yaml mounts all four photo folders as one for that.
- **Whatever else writes into the inbox has to write under another name first, and rename the file once it's whole.** A JPG that stood still for a minute halfway would be taken as it is. Step 5.5's upload is the next such writer. An upload also has to hand on the photo's own name, as text and never as a file name or a path (SEC-5), because another save of one photo is told by its name and the second it was taken.
- **ExifTool and libvips ship in the image under GEN-9's exception**, each in files of its own beside its license notice. ExifTool's terms, which are Perl's, are in the LICENSE and bin/README of exiftool-vendored.pl. libvips and the libraries built into it are listed, each with its own terms, in the README of sharp's libvips package. The texts of the GPL, the LGPL and the Artistic License are in the base image's /usr/share/common-licenses.
- **The image is larger**: about 17 MB more to pull, and 70 MB more on disk. It gains no Perl package, because ExifTool runs on the Perl that Debian's base has. The image job's smoke test, in which the server reads a photo, fails if a new base image ever comes without it.
- **The inbox is no place to keep a photo.** The server takes the file out of it, and what stays is the original, under the photo's ID.

I'd come back to this if:

- A photo turns up cut off, though its size and its time stood still for a minute.
- Two minutes prove too long to wait at the wall.
- A look into the inbox every minute keeps the NAS's disks from ever going to sleep.
