import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

import { VideoCompressorTool } from "@/modules/video-compressor/presentation/components/video-compressor-tool";
import { MAX_VIDEO_FILE_BYTES } from "@/modules/video-compressor/domain/video-compressor";

const originalDuration = Object.getOwnPropertyDescriptor(
  HTMLMediaElement.prototype,
  "duration",
);
const originalCaptureStream = Object.getOwnPropertyDescriptor(
  HTMLVideoElement.prototype,
  "captureStream",
);

describe("VideoCompressorTool file lifecycle", () => {
  afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
    if (originalDuration) {
      Object.defineProperty(
        HTMLMediaElement.prototype,
        "duration",
        originalDuration,
      );
    } else {
      Reflect.deleteProperty(HTMLMediaElement.prototype, "duration");
    }
    if (originalCaptureStream) {
      Object.defineProperty(
        HTMLVideoElement.prototype,
        "captureStream",
        originalCaptureStream,
      );
    } else {
      Reflect.deleteProperty(HTMLVideoElement.prototype, "captureStream");
    }
  });

  it("rejects non-video files and leaves compression unavailable", () => {
    render(<VideoCompressorTool language="en" />);

    fireEvent.change(
      screen.getByLabelText("Video file", { selector: "input" }),
      {
        target: {
          files: [new File(["not video"], "notes.txt", { type: "text/plain" })],
        },
      },
    );

    expect(screen.getByRole("alert")).toHaveTextContent("Invalid video file.");
    expect(
      screen.getByRole("button", { name: "Compress video" }),
    ).toBeDisabled();
    expect(
      screen.getByLabelText("Video file", { selector: "input" }),
    ).toHaveAttribute(
      "accept",
      "video/*,.mp4,.m4v,.mov,.webm,.ogv,.ogg,.avi,.mkv",
    );
  });

  it("rejects files above the limit before creating a preview URL", () => {
    const createObjectURL = vi.spyOn(URL, "createObjectURL");
    render(<VideoCompressorTool language="en" />);
    const oversizedVideo = new File(["video"], "large.mp4", {
      type: "video/mp4",
    });
    Object.defineProperty(oversizedVideo, "size", {
      value: MAX_VIDEO_FILE_BYTES + 1,
    });

    fireEvent.change(
      screen.getByLabelText("Video file", { selector: "input" }),
      {
        target: { files: [oversizedVideo] },
      },
    );

    expect(screen.getByRole("alert")).toHaveTextContent(
      "The video exceeds the 200 MB limit.",
    );
    expect(
      screen.getByRole("button", { name: "Compress video" }),
    ).toBeDisabled();
    expect(createObjectURL).not.toHaveBeenCalled();
  });

  it("releases the previous preview and clears it when a non-video replaces it", async () => {
    const createObjectURL = vi
      .spyOn(URL, "createObjectURL")
      .mockReturnValueOnce("blob:video-preview")
      .mockReturnValue("");
    const revokeObjectURL = vi.spyOn(URL, "revokeObjectURL");
    render(<VideoCompressorTool language="en" />);
    const input = screen.getByLabelText("Video file", { selector: "input" });

    fireEvent.change(input, {
      target: {
        files: [new File(["video"], "clip.mp4", { type: "video/mp4" })],
      },
    });
    expect(await screen.findByLabelText("Original video")).toHaveAttribute(
      "src",
      "blob:video-preview",
    );

    fireEvent.change(input, {
      target: {
        files: [new File(["text"], "notes.txt", { type: "text/plain" })],
      },
    });

    expect(screen.queryByLabelText("Original video")).not.toBeInTheDocument();
    expect(screen.getByRole("alert")).toHaveTextContent("Invalid video file.");
    await waitFor(() =>
      expect(revokeObjectURL).toHaveBeenCalledWith("blob:video-preview"),
    );
    expect(createObjectURL).toHaveBeenCalledTimes(1);
  });

  it("stops the active recorder and capture tracks when compression is cancelled", async () => {
    const stopTrack = vi.fn();
    const recorderInstances: FakeMediaRecorder[] = [];
    vi.stubGlobal(
      "MediaRecorder",
      class extends FakeMediaRecorder {
        static isTypeSupported = vi.fn(() => true);

        constructor(stream: MediaStream, options: MediaRecorderOptions) {
          super(stream, options);
          recorderInstances.push(this);
        }
      },
    );
    vi.spyOn(URL, "createObjectURL").mockReturnValue("blob:video");
    vi.spyOn(URL, "revokeObjectURL").mockImplementation(() => undefined);
    vi.spyOn(HTMLMediaElement.prototype, "load").mockImplementation(function (
      this: HTMLMediaElement,
    ) {
      this.dispatchEvent(new Event("loadedmetadata"));
    });
    vi.spyOn(HTMLMediaElement.prototype, "play").mockResolvedValue(undefined);
    vi.spyOn(HTMLMediaElement.prototype, "pause").mockImplementation(() => {});
    Object.defineProperty(HTMLMediaElement.prototype, "duration", {
      configurable: true,
      value: 1,
    });
    Object.defineProperty(HTMLVideoElement.prototype, "captureStream", {
      configurable: true,
      value: vi.fn(
        () =>
          ({
            getVideoTracks: () => [{ readyState: "live", stop: stopTrack }],
            getTracks: () => [{ readyState: "live", stop: stopTrack }],
          }) as unknown as MediaStream,
      ),
    });

    render(<VideoCompressorTool language="en" />);
    fireEvent.change(
      screen.getByLabelText("Video file", { selector: "input" }),
      {
        target: {
          files: [new File(["video"], "clip.mp4", { type: "video/mp4" })],
        },
      },
    );
    fireEvent.click(screen.getByRole("button", { name: "Compress video" }));

    const cancelButton = await screen.findByRole("button", { name: "Cancel" });
    expect(recorderInstances).toHaveLength(1);
    fireEvent.click(cancelButton);

    await waitFor(() =>
      expect(
        screen.getByRole("button", { name: "Compress video" }),
      ).toBeEnabled(),
    );
    expect(recorderInstances[0].stop).toHaveBeenCalledTimes(1);
    expect(stopTrack).toHaveBeenCalledTimes(1);
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
    expect(screen.queryByLabelText("Re-encoded video")).not.toBeInTheDocument();
  });
});

class FakeMediaRecorder extends EventTarget {
  static isTypeSupported = vi.fn(() => true);
  readonly mimeType = "video/webm";
  readonly stop = vi.fn(() => {
    this.state = "inactive";
    this.dispatchEvent(new Event("stop"));
  });
  state: RecordingState = "inactive";

  constructor(...args: [MediaStream, MediaRecorderOptions?]) {
    super();
    void args;
  }

  start() {
    this.state = "recording";
  }
}
