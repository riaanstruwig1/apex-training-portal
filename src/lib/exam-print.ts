import "server-only";
import fs from "node:fs/promises";
import path from "node:path";
import { imageSize } from "image-size";
import {
  Document,
  Paragraph,
  TextRun,
  ImageRun,
  Table,
  TableRow,
  TableCell,
  WidthType,
  AlignmentType,
  BorderStyle,
  HeadingLevel,
  Footer,
  PageNumber,
  TableBorders,
  TabStopType,
  ShadingType,
} from "docx";
import type { ExamDetail, AttemptView } from "@/lib/exams";
import { effectiveMarks } from "@/lib/exam-marks";
import { isExamCourse } from "@/lib/exam-course";

const NO_BORDERS = TableBorders.NONE;

const MAX_IMAGE_WIDTH = 360; // px, on-page width for embedded diagrams

async function loadImageAt(filePath: string, maxWidth: number) {
  const buffer = await fs.readFile(filePath);
  const dims = imageSize(buffer);
  const scale = Math.min(1, maxWidth / dims.width);
  return {
    data: buffer,
    width: Math.round(dims.width * scale),
    height: Math.round(dims.height * scale),
  };
}

async function loadImage(slug: string, filename: string) {
  return loadImageAt(
    path.join(process.cwd(), "public", "exam-media", slug, filename),
    MAX_IMAGE_WIDTH
  );
}

/** Apex DTO logo for the radio exam's front page (28 Oct 2026). */
async function loadApexLogo() {
  return loadImageAt(path.join(process.cwd(), "public", "apex-logo.png"), 147);
}

async function loadLogo() {
  return loadImageAt(
    path.join(process.cwd(), "public", "exam-media", "_branding", "sahpa-logo.png"),
    150
  );
}

function fieldLine(label: string, value: string) {
  return new Paragraph({
    spacing: { after: 100 },
    children: [
      new TextRun({ text: `${label}: `, bold: true }),
      new TextRun({ text: value }),
    ],
  });
}

function hr() {
  return new Paragraph({
    border: { bottom: { style: BorderStyle.SINGLE, size: 6, color: "999999" } },
    spacing: { after: 200 },
  });
}

export async function buildExamDocx(
  studentName: string,
  exam: ExamDetail,
  attempt: AttemptView
) {
  // The PG and PPG exams' cover pages are byte-for-byte replicas of their
  // official SAHPA/SACAA master papers -- logo, the fraction marks table,
  // and verbatim instructional text -- and none of that belongs on any
  // other exam. Every other category (currently just the RT radio exam)
  // gets a plain, honest cover instead: no SAHPA branding, no invented
  // regulatory text, just the student's answers and score.
  const useSahpaMasterCover = exam.category === "pg" || exam.category === "ppg" || exam.category === "ppt";

  // Batch 113: the combined PPG/PPT/PPC exam prints like the SAHPA paper
  // (Word/PDF draft approved 11 Dec 2026): multiple-choice questions with
  // their a-d options, the student's own pick ticked or crossed, the course
  // tick box, "C / D / E" marks column and a version footer.
  const combined = exam.hasCourseSections;
  const courseChoice = attempt.courseChoice;
  const sectionLabel = (code: string, course: string | null) =>
    combined && course && course !== "common" ? "C / D / E" : code;

  const dateWritten = attempt.submittedAt
    ? attempt.submittedAt.toLocaleDateString()
    : "";
  const dateMarked = attempt.verifiedAt ? attempt.verifiedAt.toLocaleDateString() : "";
  const instructorName = attempt.verifiedByName ?? "";

  const logoPara = useSahpaMasterCover
    ? await loadLogo().then(
        (logo) =>
          new Paragraph({
            alignment: AlignmentType.CENTER,
            spacing: { after: 200 },
            children: [
              new ImageRun({
                type: "png",
                data: logo.data,
                transformation: { width: logo.width, height: logo.height },
              }),
            ],
          })
      )
    : [
        await loadApexLogo().then(
          (logo) =>
            new Paragraph({
              alignment: AlignmentType.CENTER,
              spacing: { after: 80 },
              children: [
                new ImageRun({
                  type: "png",
                  data: logo.data,
                  transformation: { width: logo.width, height: logo.height },
                }),
              ],
            })
        ),
        new Paragraph({
          alignment: AlignmentType.CENTER,
          spacing: { after: 240 },
          children: [new TextRun({ text: "Paramotor SA (Pty) Ltd t/a Apex Adventures  -  SACAA DTO 0012", bold: true, size: 20 })],
        }),
      ];

  const tick = (c: string) => (courseChoice === c ? "[ X ]" : "[   ]");
  const headerParas = [
    fieldLine("Student Name", studentName),
    ...(combined
      ? [
          fieldLine("Student No", "________________________________"),
          fieldLine("Course (tick one)", `${tick("ppg")} PPG        ${tick("ppt")} PPT        ${tick("ppc")} PPC`),
        ]
      : []),
    fieldLine("Date Exam written", dateWritten),
    fieldLine("Instructor name", instructorName),
    fieldLine("Instructor Signature", ""),
    fieldLine("Date Marked", dateMarked),
  ];

  // Marks block: reproduces the master paper's own layout -- section
  // letters over a fraction of marks-obtained over marks-available, e.g.
  // "12 + 16.5 + ... = 61.5 = 31.5%" with the section totals (20 50 34 67
  // 9 15 195) as the denominators and "Pass Mark = 85%" alongside them.
  // Uses the CFI's corrected mark where one was set (13 Oct 2026).
  const sectionEarned = exam.sections.map((s) =>
    s.questions.reduce((sum, q) => sum + effectiveMarks(q), 0)
  );
  const grandEarned = sectionEarned.reduce((a, b) => a + b, 0);
  const grandTotal = exam.totalMarks;
  const percent = grandTotal > 0 ? (grandEarned / grandTotal) * 100 : 0;

  function fmtMark(n: number) {
    const rounded = Math.round(n * 100) / 100;
    return Number.isInteger(rounded) ? String(rounded) : rounded.toFixed(2);
  }

  function marksCell(
    runs: TextRun[],
    opts: { bar?: boolean; align?: (typeof AlignmentType)[keyof typeof AlignmentType] } = {}
  ) {
    return new TableCell({
      borders: opts.bar
        ? {
            bottom: { style: BorderStyle.SINGLE, size: 6, color: "000000" },
          }
        : undefined,
      children: [
        new Paragraph({
          alignment: opts.align ?? AlignmentType.CENTER,
          children: runs,
        }),
      ],
    });
  }
  const run = (text: string, opts: { bold?: boolean; italics?: boolean; size?: number } = {}) =>
    new TextRun({ text, ...opts });

  // Two-row fraction under a bottom-border "bar": marks earned per
  // section (+ grand total, + percent) on top, marks available below --
  // exactly the "----- / 20" layout of the master paper, just filled in.
  const letterRow = new TableRow({
    children: [
      ...exam.sections.map((s) => marksCell([run(sectionLabel(s.code, s.course), { bold: true })])),
      marksCell([]),
      marksCell([]),
    ],
  });
  const numeratorRow = new TableRow({
    children: [
      ...sectionEarned.map((v) => marksCell([run(fmtMark(v))], { bar: true })),
      marksCell([run(`= ${fmtMark(grandEarned)}`, { bold: true })], { bar: true }),
      marksCell([run(`= ${percent.toFixed(1)} %`, { bold: true })], { bar: true }),
    ],
  });
  const denominatorRow = new TableRow({
    children: [
      ...exam.sections.map((s) => marksCell([run(fmtMark(s.totalMarks))])),
      marksCell(
        [
          run(fmtMark(grandTotal)),
          run(`   Pass Mark = ${exam.passPercent}%`, { italics: true, size: 18 }),
        ],
        { align: AlignmentType.LEFT }
      ),
      marksCell([]),
    ],
  });

  // The A-F fraction table is a direct copy of the SAHPA/SACAA master
  // paper's own layout and only makes sense when this exam actually has
  // that multi-section "airlaw etc." shape. Every other exam (the
  // single-section RT radio exam, and anything else added later) gets a
  // plain "score / total (percent)" line instead -- no invented table.
  const marksTable = useSahpaMasterCover
    ? new Table({
        width: { size: 100, type: WidthType.PERCENTAGE },
        borders: NO_BORDERS,
        columnWidths: exam.sections.map(() => 800).concat([2300, 1000]),
        rows: [letterRow, numeratorRow, denominatorRow],
      })
    : new Paragraph({
        spacing: { after: 100 },
        children: [
          run(`${fmtMark(grandEarned)} / ${fmtMark(grandTotal)}`, { bold: true, size: 28 }),
          run(`   (${percent.toFixed(1)}%)   `, { bold: true, size: 28 }),
          run(`Pass mark: ${exam.passPercent}%`, { italics: true, size: 18 }),
        ],
      });

  // Result is folded in as a plain, small line rather than a big banner,
  // so the official SACAA layout above it is left untouched.
  const resultLine = new Paragraph({
    spacing: { before: 150, after: 300 },
    children: [
      new TextRun({ text: "Result: ", bold: true }),
      new TextRun({
        text: attempt.passed ? "PASS" : "FAIL",
        bold: true,
        color: attempt.passed ? "1a7a3a" : "c0392b",
      }),
      ...(attempt.resultOverride
        ? [
            new TextRun({
              text: `  (final result set by the CFI${attempt.resultOverrideNote ? `: ${attempt.resultOverrideNote}` : ""})`,
              italics: true,
            }),
          ]
        : []),
      ...(useSahpaMasterCover && !attempt.mustPassSectionsOk && !attempt.resultOverride
        ? [
            new TextRun({
              text: "  (not every Airlaw question was correct -- those must all be right to pass)",
              italics: true,
            }),
          ]
        : []),
    ],
  });

  const titleParas = [
    new Paragraph({
      spacing: { before: 100, after: 0 },
      children: [new TextRun({ text: exam.title.toUpperCase(), bold: true, size: 56 })],
    }),
  ];
  if (combined) {
    titleParas.push(
      new Paragraph({
        spacing: { after: 40 },
        children: [new TextRun({ text: "PPG  -  PPT  -  PPC", bold: true, size: 28 })],
      })
    );
  }
  if (exam.subtitle) {
    titleParas.push(
      new Paragraph({
        spacing: { after: 200 },
        children: [new TextRun({ text: exam.subtitle, size: 20 })],
      })
    );
  }

  // Verbatim from each exam's own SACAA/SAHPA master paper -- do not
  // reword, this is the instruction block students and instructors
  // expect to see. Only PG and PPG have a master paper this text belongs
  // to; other exams get a short factual note instead of borrowed
  // regulatory language.
  const pgInstructionParas = [
    new Paragraph({
      spacing: { after: 80 },
      children: [
        new TextRun({
          text: "You are encouraged to complete this paper as soon as convenient, during or after your course, whilst all information is still fresh in your mind.",
        }),
      ],
    }),
    new Paragraph({
      spacing: { after: 200 },
      children: [new TextRun({ text: "All 'airlaw' questions to be passed.", bold: true })],
    }),
    new Paragraph({
      spacing: { after: 40 },
      children: [
        new TextRun({
          text: "NOTE: This is an open book research examination. Please answer concisely. The test answers must be your own effort and should not be copied from others!",
        }),
      ],
    }),
    new Paragraph({
      spacing: { after: 40 },
      children: [
        new TextRun({
          text: "Draw sketches where required (distinguish between describe and/or illustrate).",
        }),
      ],
    }),
    new Paragraph({
      spacing: { after: 40 },
      children: [
        new TextRun({ text: "Where sketches are provided, write/draw answers on them." }),
      ],
    }),
    new Paragraph({
      spacing: { after: 300 },
      children: [
        new TextRun({
          text: "The test can be completed online and then printed to finish the drawings/illustrations and hard copy to be submitted to your instructor.",
        }),
      ],
    }),
  ];

  const ppgInstructionParas = [
    new Paragraph({
      spacing: { after: 80 },
      children: [
        new TextRun({
          text: "You are encouraged to complete this paper as soon as convenient, after or during your course, whilst all information is still fresh in your mind.",
        }),
      ],
    }),
    new Paragraph({
      spacing: { after: 200 },
      children: [new TextRun({ text: "Air law questions to be passed, 100%", bold: true })],
    }),
    new Paragraph({
      spacing: { after: 40 },
      children: [
        new TextRun({
          text: "NOTE: This is an open book research examination. Please answer concisely. The test answers must be your own effort, and should not be copied from others!",
        }),
      ],
    }),
    new Paragraph({
      spacing: { after: 40 },
      children: [
        new TextRun({
          text: "Draw sketches where required (distinguish between describe and/or illustrate).",
        }),
      ],
    }),
    new Paragraph({
      spacing: { after: 40 },
      children: [
        new TextRun({ text: "Where sketches are provided, write answers on them." }),
      ],
    }),
    new Paragraph({
      spacing: { after: 300 },
      children: [
        new TextRun({
          text: "All Answers must be typed out, NO handwritten Answers and must be in English.",
        }),
      ],
    }),
  ];

  const genericInstructionParas = [
    new Paragraph({
      spacing: { after: 300 },
      children: [
        new TextRun({
          text: "Printed record of a completed online exam, for the training file.",
          italics: true,
        }),
      ],
    }),
  ];

  const commonTotal = exam.sections.filter((x) => !x.course || x.course === "common").reduce((n, x) => n + x.totalMarks, 0);
  const courseTotal = exam.totalMarks - commonTotal;
  const instr = (text: string, bold = false) =>
    new Paragraph({ spacing: { after: 60 }, children: [new TextRun({ text, bold })] });
  const combinedInstructionParas = [
    instr("You are encouraged to complete this paper as soon as convenient, after or during your course, whilst all information is still fresh in your mind."),
    instr("Air law questions (Section A) to be passed, 100%", true),
    instr("HOW THIS PAPER IS SET UP:", true),
    instr(`Section A (Air Law & Radio) and Section B (Engine, Safety & General Airmanship) are common and must be answered by every candidate (${commonTotal} marks).`),
    instr(`Then answer ONLY the one section that matches your course: Section C for PPG, Section D for PPT, Section E for PPC (${courseTotal} marks each). Total ${commonTotal + courseTotal} marks.`),
    instr("This is a multiple-choice paper. Each question has ONE correct answer. Circle the letter (a, b, c or d) of the answer you choose. Marks per question are shown at the right of each question."),
    instr("NOTE: This is an open book research examination. The test answers must be your own effort, and should not be copied from others!"),
    instr("If you change an answer, cross out the first choice clearly and circle the new one."),
  ];

  const instructionParas =
    combined
      ? combinedInstructionParas
      : exam.category === "pg"
      ? pgInstructionParas
      : exam.category === "ppg" || exam.category === "ppt"
        ? ppgInstructionParas
        : genericInstructionParas;

  const body: (Paragraph | Table)[] = [
    ...(Array.isArray(logoPara) ? logoPara : logoPara ? [logoPara] : []),
    ...headerParas,
    hr(),
    new Paragraph({
      children: [new TextRun({ text: "MARKS", bold: true, underline: {} })],
      spacing: { after: 100 },
    }),
    marksTable,
    resultLine,
    ...titleParas,
    ...instructionParas,
  ];

  for (const [sectionIdx, section] of exam.sections.entries()) {
    if (combined) {
      const isCommon = !section.course || section.course === "common";
      const mustPass = (exam.mustPassSections ?? "").split(",").map((c) => c.trim()).includes(section.code);
      const note = isCommon
        ? `Compulsory for all candidates.${mustPass ? " Must be answered 100% correctly." : ""}`
        : `Answer this section ONLY if your course is ${isExamCourse(section.course) ? section.course.toUpperCase() : ""}.`;
      body.push(
        new Paragraph({
          pageBreakBefore: true,
          spacing: { before: 120, after: 40 },
          shading: { type: ShadingType.CLEAR, fill: "E8E8E8", color: "auto" },
          keepNext: true,
          children: [
            new TextRun({
              text: `SECTION ${section.code}: ${section.name}  -  ${fmtMark(section.totalMarks)} marks`,
              bold: true,
              size: 22,
            }),
          ],
        }),
        new Paragraph({ spacing: { after: 160 }, keepNext: true, children: [new TextRun({ text: note, italics: true, size: 19 })] })
      );
      for (const q of section.questions) {
        const got = effectiveMarks(q);
        const isCorrect = got >= q.marks;
        const humanNumber = q.code.replace(".", "");
        body.push(
          new Paragraph({
            tabStops: [{ type: TabStopType.RIGHT, position: 9638 }],
            keepNext: true,
            keepLines: true,
            spacing: { before: 200, after: 50 },
            children: [
              new TextRun({ text: `Question ${humanNumber}:`, bold: true, size: 21 }),
              new TextRun({ text: "\t" }),
              new TextRun({ text: `(${fmtMark(q.marks)})`, bold: true, size: 21 }),
            ],
          }),
          new Paragraph({ keepNext: true, keepLines: true, spacing: { after: 70 }, children: [new TextRun({ text: q.prompt, size: 20 })] })
        );
        q.options.forEach((o, i) => {
          const picked = o.id === q.selectedOptionId;
          body.push(
            new Paragraph({
              indent: { left: 400, hanging: 300 },
              spacing: { after: 30 },
              keepLines: true,
              keepNext: i < q.options.length - 1,
              children: [
                new TextRun({ text: `${o.label.toLowerCase()})  ${o.text ?? ""}`, size: 20, bold: picked }),
                ...(picked
                  ? [new TextRun({ text: isCorrect ? "   ✔" : "   ✘", bold: true, color: isCorrect ? "1a7a3a" : "c0392b", size: 22 })]
                  : []),
              ],
            })
          );
        });
        if (!q.selectedOptionId) {
          body.push(new Paragraph({ spacing: { before: 30 }, children: [new TextRun({ text: "(no answer)", italics: true, size: 19 })] }));
        }
        if (q.awardedMarks !== null || q.staffNote || q.answerChanged) {
          const orig = q.options.find((o) => o.id === q.originalOptionId);
          body.push(
            new Paragraph({
              spacing: { before: 40 },
              children: [
                ...(q.answerChanged
                  ? [new TextRun({ text: `Answer corrected by instructor (student's answer: ${orig ? orig.label.toLowerCase() : "none"}). `, bold: true, color: "8a5a00", size: 19 })]
                  : []),
                ...(q.awardedMarks !== null
                  ? [new TextRun({ text: `Mark corrected: ${fmtMark(got)} / ${q.marks}. `, bold: true, color: "8a5a00", size: 19 })]
                  : []),
                ...(q.staffNote ? [new TextRun({ text: `Instructor note: ${q.staffNote}`, italics: true, size: 19 })] : []),
              ],
            })
          );
        }
      }
      body.push(
        new Paragraph({
          spacing: { before: 150, after: 100 },
          alignment: AlignmentType.RIGHT,
          children: [new TextRun({ text: `Section Total: ${fmtMark(sectionEarned[sectionIdx])} / ${fmtMark(section.totalMarks)}`, bold: true })],
        })
      );
      continue;
    }
    body.push(
      new Paragraph({
        heading: HeadingLevel.HEADING_2,
        pageBreakBefore: sectionIdx === 0,
        spacing: { before: 300, after: 150 },
        children: [
          new TextRun({ text: `SECTION ${section.code}: ${section.name}`, bold: true }),
        ],
      })
    );

    for (const q of section.questions) {
      // Print never reveals which option would have been correct -- only
      // the student's own answer, ticked or crossed. It also never shows
      // the other options, so the paper reads as an open-answer exam
      // rather than a multiple-choice one.
      const selected = q.options.find((o) => o.id === q.selectedOptionId);
      const got = effectiveMarks(q);
      const isCorrect = got >= q.marks;
      const humanNumber = q.code.replace(/^[A-F]\./, "");
      const promptText = q.printPrompt ?? q.prompt;

      body.push(
        new Paragraph({
          spacing: { before: 200, after: 80 },
          children: [
            new TextRun({ text: `${humanNumber}. `, bold: true }),
            new TextRun({ text: promptText }),
            new TextRun({ text: `  (${q.marks} mk)`, italics: true }),
          ],
        })
      );

      if (q.stemImage) {
        const img = await loadImage(exam.slug, q.stemImage);
        body.push(
          new Paragraph({
            children: [
              new ImageRun({
                type: "jpg",
                data: img.data,
                transformation: { width: img.width, height: img.height },
              }),
            ],
          })
        );
      }

      const answerRuns: (Paragraph | Table)[] = [];
      if (selected?.image) {
        const img = await loadImage(exam.slug, selected.image);
        answerRuns.push(
          new Paragraph({
            spacing: { before: 60 },
            children: [
              new TextRun({ text: "Answer:  " }),
              new TextRun({
                text: isCorrect ? "✔" : "✘",
                bold: true,
                color: isCorrect ? "1a7a3a" : "c0392b",
              }),
            ],
          }),
          new Paragraph({
            children: [
              new ImageRun({
                type: "jpg",
                data: img.data,
                transformation: { width: img.width, height: img.height },
              }),
            ],
          })
        );
      } else {
        answerRuns.push(
          new Paragraph({
            spacing: { before: 60 },
            children: [
              new TextRun({ text: "Answer: ", bold: true }),
              new TextRun({ text: selected ? `${selected.text}` : "(no answer)" }),
              new TextRun({ text: "  " }),
              new TextRun({
                text: isCorrect ? "✔" : "✘",
                bold: true,
                color: isCorrect ? "1a7a3a" : "c0392b",
              }),
            ],
          })
        );
      }
      body.push(...answerRuns);
      if (q.awardedMarks !== null || q.staffNote || q.answerChanged) {
        const orig = q.options.find((o) => o.id === q.originalOptionId);
        body.push(
          new Paragraph({
            spacing: { before: 40 },
            children: [
              ...(q.answerChanged
                ? [
                    new TextRun({
                      text: `Answer corrected by instructor (student's answer: ${orig ? orig.text ?? orig.label : "none"}). `,
                      bold: true,
                      color: "8a5a00",
                    }),
                  ]
                : []),
              ...(q.awardedMarks !== null
                ? [new TextRun({ text: `Mark corrected: ${fmtMark(got)} / ${q.marks}. `, bold: true, color: "8a5a00" })]
                : []),
              ...(q.staffNote ? [new TextRun({ text: `Instructor note: ${q.staffNote}`, italics: true })] : []),
            ],
          })
        );
      }
    }

    const sIdx = exam.sections.indexOf(section);
    body.push(
      new Paragraph({
        spacing: { before: 150, after: 100 },
        alignment: AlignmentType.RIGHT,
        children: [
          new TextRun({
            text: `Section Total: ${sectionEarned[sIdx]} / ${section.totalMarks}`,
            bold: true,
          }),
        ],
      }),
      hr()
    );
  }

  body.push(
    new Paragraph({
      alignment: AlignmentType.RIGHT,
      spacing: { before: 100 },
      children: [
        new TextRun({
          text: `Grand Total: ${grandEarned} / ${grandTotal}  (${percent.toFixed(1)}%)`,
          bold: true,
          size: 26,
        }),
      ],
    })
  );

  // Batch 90 (Riaan, 3 Nov 2026): radio exam's last item -- the student's
  // three call sign choices (no marks). Keep in step with exam-sahpa-pdf.ts.
  if (exam.category === "rt") {
    const cs = attempt.callSignChoices ?? ["", "", ""];
    body.push(
      hr(),
      new Paragraph({
        spacing: { before: 120, after: 60 },
        children: [
          new TextRun({ text: "Call sign of choice", bold: true, size: 24 }),
          new TextRun({ text: "  (no marks - to confirm on the CA 62-16 application)", italics: true, size: 20 }),
        ],
      }),
      new Paragraph({
        children: cs.flatMap((c, i) => [
          new TextRun({ text: `Choice ${i + 1}: `, size: 22 }),
          new TextRun({ text: c || "-", bold: true, size: 22 }),
          new TextRun({ text: i < 2 ? "        " : "", size: 22 }),
        ]),
      })
    );
  }

  const pageFooter = combined
    ? new Footer({
        children: [
          new Paragraph({
            alignment: AlignmentType.CENTER,
            style: "Footer",
            children: [
              new TextRun({ text: `SAHPA Powered Flight Theoretical Knowledge Test (PPG / PPT / PPC) \u2013 ${exam.subtitle ?? ""} - Page `, size: 16, color: "666666" }),
              new TextRun({ children: [PageNumber.CURRENT], size: 16, color: "666666" }),
              new TextRun({ text: " of ", size: 16, color: "666666" }),
              new TextRun({ children: [PageNumber.TOTAL_PAGES], size: 16, color: "666666" }),
            ],
          }),
        ],
      })
    : new Footer({
    children: [
      new Paragraph({
        border: { top: { style: BorderStyle.SINGLE, size: 8, color: "8B0000" } },
        spacing: { before: 100 },
        alignment: AlignmentType.RIGHT,
        children: [
          new TextRun({ children: ["Page ", PageNumber.CURRENT], size: 18 }),
        ],
      }),
    ],
  });

  const doc = new Document({
    ...(combined
      ? {
          styles: {
            default: { document: { run: { font: "Arial", size: 20 } } },
            paragraphStyles: [{ id: "Footer", name: "footer", basedOn: "Normal", run: { size: 16, color: "666666", font: "Arial" } }],
          },
        }
      : {}),
    sections: [
      {
        properties: {},
        footers: { default: pageFooter },
        children: body,
      },
    ],
  });

  return doc;
}
