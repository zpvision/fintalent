package academy

import (
	"reflect"
	"testing"
)

func TestDescribeProgramDraft(t *testing.T) {
	before := Program{Modules: []Module{
		{Key: "first", Title: "Original module", Status: "published", Lessons: []Lesson{
			{Key: "removed", Title: "Old lesson", Status: "published"},
			{Key: "moved", Title: "Moving lesson", Status: "published"},
			{Key: "unchanged", Title: "Same lesson", Status: "published"},
			{Key: "archived", Title: "Archived lesson", Status: "published"},
		}},
		{Key: "other", Title: "Another module", Status: "draft"},
	}}
	after := clone(before)
	first, other := &after.Modules[0], &after.Modules[1]
	first.Title = "Renamed module"
	other.Lessons = []Lesson{first.Lessons[1]}
	first.Lessons = first.Lessons[2:]
	first.Lessons[1].Status = "draft"
	first.Lessons = append([]Lesson{{Key: "new", Title: "New draft lesson", Status: "draft"}}, first.Lessons...)
	got := describeProgramDraft(before, after)
	want := []draftChange{
		{Key: "first", Kind: "module", Title: "Renamed module", Actions: []string{"edited"}},
		{Key: "new", Kind: "lesson", Title: "New draft lesson", Module: "Renamed module", Actions: []string{"added"}},
		{Key: "archived", Kind: "lesson", Title: "Archived lesson", Module: "Renamed module", Actions: []string{"draft"}},
		{Key: "moved", Kind: "lesson", Title: "Moving lesson", Module: "Another module", Actions: []string{"moved"}},
		{Key: "removed", Kind: "lesson", Title: "Old lesson", Module: "Original module", Actions: []string{"removed"}},
	}
	if !reflect.DeepEqual(got, want) {
		t.Fatalf("changes = %#v, want %#v", got, want)
	}
	after.Modules[0], after.Modules[1] = after.Modules[1], after.Modules[0]
	if got := describeProgramDraft(before, after); !reflect.DeepEqual(got[0].Actions, []string{"reordered"}) {
		t.Fatalf("module reordering missing: %#v", got)
	}
}
