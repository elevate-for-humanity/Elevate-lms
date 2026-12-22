import {
  cleanup,
  fireEvent,
  render,
  screen,
  within,
} from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { useEffect } from "react";
import LearningWorkspace from "@/components/lms/LearningWorkspace";
import BeautyWorkbookSimulator from "@/components/lms/BeautyWorkbookSimulator";
import HvacWorkbookTeaching from "@/components/lms/HvacWorkbookTeaching";

vi.mock("@/components/lms/WorkbookNarration", () => ({ default: () => null }));
const model = vi.hoisted(() => ({ fail: false, mounts: 0 }));
vi.mock("@/components/lms/WorkbookStation3D", async () => {
  const { useEffect } = await import("react");
  return {
    default: ({
      selectedPointId,
      onSelectPoint,
    }: {
      selectedPointId: string | null;
      onSelectPoint: (id: string) => void;
    }) => {
      useEffect(() => {
        model.mounts++;
      }, []);
      if (model.fail) throw new Error("WebGL unavailable");
      return (
        <div data-testid="beauty-3d-model" aria-label="3D cosmetology model">
          <p>Model selected target: {selectedPointId ?? "none"}</p>
          <button type="button" onClick={() => onSelectPoint("used")}>
            Select used container in model
          </button>
          <button type="button" onClick={() => onSelectPoint("clean")}>
            Select clean tray in model
          </button>
        </div>
      );
    },
  };
});
beforeEach(() => {
  model.fail = false;
  model.mounts = 0;
});
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

it("preserves the answer and mounted player when switching between phone views", () => {
  const mount = vi.fn();
  function Player() {
    useEffect(() => {
      mount();
    }, []);
    return <video aria-label="Training video" />;
  }
  render(
    <LearningWorkspace
      instructions={
        <label>
          My answer
          <textarea />
        </label>
      }
      preview={<Player />}
    />,
  );
  const answer = screen.getByRole("textbox");
  fireEvent.change(answer, { target: { value: "My work stays here" } });
  const preview = screen.getByRole("button", { name: "Lesson preview" });
  fireEvent.click(preview);
  expect(preview).toHaveAttribute("aria-pressed", "true");
  fireEvent.click(
    screen.getByRole("button", { name: "Instructions & activities" }),
  );
  expect(screen.getByRole("textbox")).toBe(answer);
  expect(answer).toHaveValue("My work stays here");
  expect(mount).toHaveBeenCalledTimes(1);
});

it("keeps salon controls and assignments in instructions while model selection and feedback update the preview", async () => {
  render(
    <LearningWorkspace
      instructions={
        <BeautyWorkbookSimulator
          slug="prestige-elevation-cosmetology"
          sectionNumber={5}
        />
      }
      preview={<p>Salon practice</p>}
    />,
  );
  const left = screen.getByRole("region", {
    name: "Instructions & activities",
  });
  const right = screen.getByRole("region", { name: "Lesson preview" });
  expect(within(left).queryByTestId("beauty-3d-model")).not.toBeInTheDocument();
  expect(
    await within(right).findByTestId("beauty-3d-model"),
  ).toBeInTheDocument();
  expect(
    within(left).getByRole("heading", { name: "3. Workbook assignment" }),
  ).toBeInTheDocument();
  expect(within(right).queryByRole("textbox")).not.toBeInTheDocument();
  fireEvent.click(
    within(left).getByRole("button", { name: "Used tool container" }),
  );
  expect(
    within(right).getByText("Selected area: Used tool container"),
  ).toBeInTheDocument();
  expect(
    within(right).getByText("Model selected target: used"),
  ).toBeInTheDocument();
  fireEvent.click(
    within(left).getByRole("radio", {
      name: "Separate it, then follow the approved cleaning and disinfection procedure",
    }),
  );
  fireEvent.click(
    within(left).getByRole("button", { name: "Check area and decision" }),
  );
  expect(
    within(right).getByText(/Correct area and decision/),
  ).toBeInTheDocument();
  expect(
    within(left).queryByText(/Correct area and decision/),
  ).not.toBeInTheDocument();
  fireEvent.click(
    within(right).getByRole("button", { name: "Select clean tray in model" }),
  );
  expect(
    within(left).getByRole("button", { name: "Clean tool tray" }),
  ).toHaveAttribute("aria-pressed", "true");
  expect(
    within(right).queryByText(/Correct area and decision/),
  ).not.toBeInTheDocument();
});

it("preserves the salon model, selected target and assignment draft across phone workspace views", async () => {
  const { container } = render(
    <LearningWorkspace
      instructions={
        <BeautyWorkbookSimulator
          slug="prestige-elevation-cosmetology"
          sectionNumber={5}
        />
      }
      preview={null}
    />,
  );
  const left = screen.getByRole("region", {
    name: "Instructions & activities",
  });
  const right = screen.getByRole("region", { name: "Lesson preview" });
  const scene = await within(right).findByTestId("beauty-3d-model");
  const answer = within(left).getByRole("textbox");
  fireEvent.click(
    within(left).getByRole("button", { name: "Used tool container" }),
  );
  fireEvent.change(answer, {
    target: { value: "My station-turnover checklist and trainer observation." },
  });
  fireEvent.click(
    screen.getByRole("button", { name: "Lesson preview", exact: true }),
  );
  expect(container.querySelector("[data-learning-workspace]")).toHaveAttribute(
    "data-view",
    "preview",
  );
  expect(within(right).getByTestId("beauty-3d-model")).toBe(scene);
  expect(
    within(right).getByText("Selected area: Used tool container"),
  ).toBeInTheDocument();
  fireEvent.click(
    screen.getByRole("button", {
      name: "Instructions & activities",
      exact: true,
    }),
  );
  expect(container.querySelector("[data-learning-workspace]")).toHaveAttribute(
    "data-view",
    "instructions",
  );
  expect(within(left).getByRole("textbox")).toBe(answer);
  expect(answer).toHaveValue(
    "My station-turnover checklist and trainer observation.",
  );
  expect(
    within(left).getByRole("button", { name: "Used tool container" }),
  ).toHaveAttribute("aria-pressed", "true");
  fireEvent.click(screen.getByRole("button", { name: "Split view" }));
  expect(model.mounts).toBe(1);
});

it("keeps fallback area controls and assignment usable on the phone instructions view when the model fails", async () => {
  model.fail = true;
  vi.spyOn(console, "error").mockImplementation(() => {});
  const { container } = render(
    <LearningWorkspace
      initialView="instructions"
      instructions={
        <BeautyWorkbookSimulator
          slug="prestige-elevation-cosmetology"
          sectionNumber={5}
        />
      }
      preview={null}
    />,
  );
  const left = screen.getByRole("region", {
    name: "Instructions & activities",
  });
  const right = screen.getByRole("region", { name: "Lesson preview" });
  await within(right).findByText(/The 3D view could not load/);
  expect(
    within(left).queryByText(/The 3D view could not load/),
  ).not.toBeInTheDocument();
  fireEvent.click(
    within(left).getByRole("button", { name: "Used tool container" }),
  );
  fireEvent.click(
    within(left).getByRole("radio", {
      name: "Separate it, then follow the approved cleaning and disinfection procedure",
    }),
  );
  fireEvent.click(
    within(left).getByRole("button", { name: "Check area and decision" }),
  );
  fireEvent.change(within(left).getByRole("textbox"), {
    target: {
      value: "The fallback lets me complete the same assignment safely.",
    },
  });
  fireEvent.click(
    screen.getByRole("button", { name: "Lesson preview", exact: true }),
  );
  expect(container.querySelector("[data-learning-workspace]")).toHaveAttribute(
    "data-view",
    "preview",
  );
  expect(
    within(right).getByText(/Correct area and decision/),
  ).toBeInTheDocument();
  fireEvent.click(
    screen.getByRole("button", {
      name: "Instructions & activities",
      exact: true,
    }),
  );
  expect(within(left).getByRole("textbox")).toHaveValue(
    "The fallback lets me complete the same assignment safely.",
  );
});

it("updates the HVAC circuit preview from the controls in the instruction panel", () => {
  render(
    <LearningWorkspace
      instructions={<HvacWorkbookTeaching number={3} />}
      preview={null}
    />,
  );
  const left = screen.getByRole("region", {
    name: "Instructions & activities",
  });
  const right = screen.getByRole("region", { name: "Lesson preview" });
  expect(
    within(right).getByRole("img", { name: /switch open, current 0.00/ }),
  ).toBeInTheDocument();
  fireEvent.click(within(left).getByRole("button", { name: "Close switch" }));
  expect(
    within(right).getByRole("img", { name: /switch closed, current 2.00/ }),
  ).toBeInTheDocument();
  fireEvent.change(within(left).getByRole("slider"), {
    target: { value: "24" },
  });
  expect(
    within(right).getByRole("img", { name: /current 1.00/ }),
  ).toBeInTheDocument();
});

it("expands either panel and restores split view without losing state", () => {
  const { container } = render(
    <LearningWorkspace
      instructions={<textarea aria-label="Written answer" />}
      preview={<video aria-label="Lesson film" />}
    />,
  );
  const answer = screen.getByRole("textbox");
  const video = container.querySelector("video");
  fireEvent.change(answer, { target: { value: "Saved practice" } });
  fireEvent.click(screen.getByRole("button", { name: "Lesson preview" }));
  expect(container.querySelector("[data-learning-workspace]")).toHaveAttribute(
    "data-view",
    "preview",
  );
  expect(container.querySelector("video")).toBe(video);
  fireEvent.click(screen.getByRole("button", { name: "Split view" }));
  expect(container.querySelector("[data-learning-workspace]")).toHaveAttribute(
    "data-view",
    "split",
  );
  expect(answer).toHaveValue("Saved practice");
});

it("opens a course at full width when requested and keeps activities available", () => {
  const { container } = render(
    <LearningWorkspace
      initialView="preview"
      instructionLabel="Workbook & lesson activities"
      previewLabel="Theory lesson & video"
      instructions={<textarea aria-label="Lesson answer" />}
      preview={<video aria-label="Lesson film" />}
    />,
  );
  expect(container.querySelector("[data-learning-workspace]")).toHaveAttribute(
    "data-view",
    "preview",
  );
  expect(
    screen.getByRole("button", { name: "Theory lesson & video" }),
  ).toHaveAttribute("aria-pressed", "true");
  fireEvent.click(
    screen.getByRole("button", { name: "Workbook & lesson activities" }),
  );
  expect(
    screen.getByRole("textbox", { name: "Lesson answer" }),
  ).toBeInTheDocument();
});

it("expands the complete lesson across the viewport and restores the same mounted player and answers", () => {
  const { container } = render(
    <LearningWorkspace
      instructions={<textarea aria-label="Workbook answer" />}
      preview={<video aria-label="Full lesson video" />}
    />,
  );
  const textarea = screen.getByRole("textbox", { name: "Workbook answer" });
  const video = screen.getByLabelText("Full lesson video");
  fireEvent.change(textarea, {
    target: { value: "Unsubmitted saved work stays mounted" },
  });
  fireEvent.click(screen.getByRole("button", { name: "Full screen lesson" }));
  expect(container.querySelector("[data-learning-workspace]")).toHaveAttribute(
    "data-expanded",
    "true",
  );
  expect(container.querySelector("[data-learning-workspace]")).toHaveAttribute(
    "data-view",
    "preview",
  );
  expect(screen.getByLabelText("Full lesson video")).toBe(video);
  fireEvent.keyDown(document, { key: "Escape" });
  expect(container.querySelector("[data-learning-workspace]")).toHaveAttribute(
    "data-expanded",
    "false",
  );
  expect(screen.getByRole("textbox", { name: "Workbook answer" })).toBe(
    textarea,
  );
  expect(textarea).toHaveValue("Unsubmitted saved work stays mounted");
});

it("reveals a simulation fragment on direct reload and same-page navigation", () => {
  window.history.replaceState({}, "", "/lesson#hvac-simulation");
  const { container, unmount } = render(
    <LearningWorkspace
      initialView="preview"
      activityFragment="hvac-simulation"
      instructions={<div id="hvac-simulation">Practice</div>}
      preview={<video />}
    />,
  );
  expect(container.querySelector("[data-learning-workspace]")).toHaveAttribute(
    "data-view",
    "instructions",
  );
  fireEvent.click(
    screen.getByRole("button", { name: "Lesson preview", exact: true }),
  );
  fireEvent(window, new HashChangeEvent("hashchange"));
  expect(container.querySelector("[data-learning-workspace]")).toHaveAttribute(
    "data-view",
    "instructions",
  );
  unmount();
  window.history.replaceState({}, "", "/lesson");
  const ordinary = render(
    <LearningWorkspace
      initialView="preview"
      activityFragment="hvac-simulation"
      instructions={<div>Practice</div>}
      preview={<video />}
    />,
  );
  expect(
    ordinary.container.querySelector("[data-learning-workspace]"),
  ).toHaveAttribute("data-view", "preview");
});
