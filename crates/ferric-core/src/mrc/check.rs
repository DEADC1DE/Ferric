//! Problems of a script text, for the editor.
//!
//! [`check_script`] runs the parser on the text and reports what it could not
//! classify. It is the parser that loads a script too, so an `Error` is
//! exactly a problem that makes the runtime refuse the script.

use super::ast::UnclassifiedKind;
use super::interp::item_notices;
use super::parse_str;

#[derive(Debug, Clone, Copy, PartialEq, Eq, serde::Serialize)]
#[serde(rename_all = "lowercase")]
pub enum ProblemSeverity {
    Error,
    Warning,
}

/// One problem of a script text, for the editor. `line` is 1-based.
#[derive(Debug, Clone, PartialEq, Eq, serde::Serialize)]
pub struct ScriptProblem {
    pub line: usize,
    pub severity: ProblemSeverity,
    pub message: String,
}

/// Checks script text and returns its problems, sorted by line. An `Error`
/// is a parse problem that keeps the runtime from loading the script; a
/// `Warning` is any other parse problem, or a notice about a single item
/// that loads anyway. The messages are the parser's and the runtime's, so
/// the editor shows what loading the script would report.
pub fn check_script(text: &str) -> Vec<ScriptProblem> {
    let script = parse_str(text);
    let mut problems: Vec<ScriptProblem> = script
        .unclassified
        .iter()
        .map(|u| {
            let (severity, message) = if u.kind.breaks_aliases() {
                (
                    ProblemSeverity::Error,
                    format!("{} (script is not loaded)", problem_message(u.kind)),
                )
            } else {
                (
                    ProblemSeverity::Warning,
                    problem_message(u.kind).to_string(),
                )
            };
            ScriptProblem {
                line: u.line,
                severity,
                message,
            }
        })
        .collect();
    problems.extend(
        item_notices(&script.items)
            .into_iter()
            .map(|(line, message)| ScriptProblem {
                line,
                severity: ProblemSeverity::Warning,
                message,
            }),
    );
    // A stable sort: the problems of one line keep the order they were found in.
    problems.sort_by_key(|p| p.line);
    problems
}

/// What one parse problem means. An error message gets its suffix from
/// `check_script`, so the two cannot disagree about which kind is an error.
fn problem_message(kind: UnclassifiedKind) -> &'static str {
    match kind {
        UnclassifiedKind::UnbalancedClose => "`}` without matching `{`",
        UnclassifiedKind::StrayOpenBrace => "`{` block outside an alias or event",
        UnclassifiedKind::UnterminatedBlock => "`{` is never closed",
        // The limit is `MAX_BLOCK_DEPTH` in `body.rs`.
        UnclassifiedKind::NestingTooDeep => "more than 32 nested blocks",
        UnclassifiedKind::MalformedAliasHeader => "alias without a name",
        UnclassifiedKind::MalformedEventHeader => {
            "event header is not `on <level>:<EVENT>:<match>:<target>:`"
        }
        UnclassifiedKind::MalformedRawHeader => "raw header is not `raw <numeric>:<match>:`",
        UnclassifiedKind::MalformedCtcpHeader => {
            "ctcp header is not `ctcp <level>:<type>:<target>:`"
        }
        UnclassifiedKind::MalformedGroupMarker => {
            "group marker is not `#name on`, `#name off` or `#name end`"
        }
        UnclassifiedKind::NestedGroup => "`#group` inside another group",
        UnclassifiedKind::UnterminatedGroup => "`#group` without `#group end`",
        UnclassifiedKind::UnmatchedGroupEnd => "`#name end` without `#name on` or `#name off`",
        UnclassifiedKind::UnterminatedMenu => "menu without closing `}`",
        UnclassifiedKind::UnterminatedDialog => "dialog without closing `}`",
        UnclassifiedKind::UnknownTopLevel => "not a command, alias, event or menu header",
    }
}
