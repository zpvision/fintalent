package academy

import "reflect"

type draftChange struct {
	Key     string   `json:"key"`
	Kind    string   `json:"kind"`
	Title   string   `json:"title"`
	Module  string   `json:"module,omitempty"`
	Lesson  string   `json:"lesson,omitempty"`
	Actions []string `json:"actions"`
}

type draftEntry struct {
	draftChange
	parent  string
	status  string
	content any
}

func draftEntries(program Program) []draftEntry {
	var entries []draftEntry
	for _, module := range program.Modules {
		module.ID = 0
		lessons := module.Lessons
		moduleStatus := module.Status
		module.Lessons = nil
		module.Status = ""
		entries = append(entries, draftEntry{
			draftChange: draftChange{Key: module.Key, Kind: "module", Title: module.Title},
			status:      moduleStatus,
			content:     module,
		})
		for _, lesson := range lessons {
			lessonStatus := lesson.Status
			lesson.Status = ""
			entries = append(entries, draftEntry{
				draftChange: draftChange{Key: lesson.Key, Kind: "lesson", Title: lesson.Title, Module: module.Title},
				parent:      module.Key,
				status:      lessonStatus,
				content:     lessonContent(lesson),
			})
		}
	}
	return entries
}

func draftEntryIndex(entries []draftEntry) map[string]draftEntry {
	index := make(map[string]draftEntry, len(entries))
	for _, entry := range entries {
		index[entry.Key] = entry
	}
	return index
}

// Compare the order of common siblings so adding one lesson does not mark
// every lesson after it as reordered.
func commonDraftPositions(entries []draftEntry, other map[string]draftEntry) map[string]int {
	positions := make(map[string]int, len(entries))
	next := map[string]int{}
	for _, entry := range entries {
		if match, ok := other[entry.Key]; ok && match.parent == entry.parent {
			positions[entry.Key] = next[entry.parent]
			next[entry.parent]++
		}
	}
	return positions
}

func describeProgramDraft(before, after Program) []draftChange {
	oldEntries, newEntries := draftEntries(before), draftEntries(after)
	oldIndex, newIndex := draftEntryIndex(oldEntries), draftEntryIndex(newEntries)
	oldPositions := commonDraftPositions(oldEntries, newIndex)
	newPositions := commonDraftPositions(newEntries, oldIndex)
	changes := []draftChange{}
	for _, entry := range newEntries {
		change := entry.draftChange
		old, exists := oldIndex[entry.Key]
		if !exists {
			change.Actions = append(change.Actions, "added")
		} else {
			switch {
			case entry.status != old.status && entry.status == "published":
				change.Actions = append(change.Actions, "enabled")
			case entry.status != old.status:
				change.Actions = append(change.Actions, "draft")
			}
			if !reflect.DeepEqual(old.content, entry.content) {
				change.Actions = append(change.Actions, "edited")
			}
			if entry.parent != old.parent {
				change.Actions = append(change.Actions, "moved")
			} else if oldPositions[entry.Key] != newPositions[entry.Key] {
				change.Actions = append(change.Actions, "reordered")
			}
		}
		if len(change.Actions) > 0 {
			changes = append(changes, change)
		}
	}
	for _, entry := range oldEntries {
		if _, exists := newIndex[entry.Key]; !exists {
			change := entry.draftChange
			change.Actions = []string{"removed"}
			changes = append(changes, change)
		}
	}
	return changes
}
