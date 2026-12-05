import { describe, expect, it } from "vitest";
import { toggleTeacherSubjectSelection } from "@/lib/teacherSubjects";

describe("toggleTeacherSubjectSelection", () => {
  it("replaces the current subject with the new one", () => {
    expect(toggleTeacherSubjectSelection(["math"], "science")).toEqual(["science"]);
  });

  it("clears the subject when it is selected again", () => {
    expect(toggleTeacherSubjectSelection(["math"], "math")).toEqual([]);
  });

  it("selects a subject when none is chosen", () => {
    expect(toggleTeacherSubjectSelection([], "math")).toEqual(["math"]);
  });
});
