package main

import (
	"net/http"
	"net/http/httptest"
	"testing"
)

func TestResolveLocale(t *testing.T) {
	cases := []struct {
		header string
		want   string
	}{
		{header: "", want: "en"},
		{header: "en-US,en;q=0.9", want: "en"},
		{header: "fr-FR,en-GB;q=0.8", want: "en"},
		{header: "de-DE", want: "en"},
	}

	for _, testCase := range cases {
		if got := resolveLocale(testCase.header); got != testCase.want {
			t.Fatalf("resolveLocale(%q) = %q, want %q", testCase.header, got, testCase.want)
		}
	}
}

func TestLocalizeAndWriteLocalizedError(t *testing.T) {
	if got := localize("en", msgRangeExceedsMaxWeeks, 105); got != "date range exceeds maximum of 105 weeks" {
		t.Fatalf("localize = %q", got)
	}

	request := httptest.NewRequest(http.MethodGet, "/api/capacity", nil)
	request.Header.Set("Accept-Language", "en-US")
	recorder := httptest.NewRecorder()

	writeLocalizedKeyError(recorder, request, http.StatusNotFound, msgPersonNotFound)
	result := recorder.Result()
	defer result.Body.Close()

	if result.Header.Get("Content-Language") != "en" {
		t.Fatalf("Content-Language = %q, want en", result.Header.Get("Content-Language"))
	}
	if result.StatusCode != http.StatusNotFound {
		t.Fatalf("status = %d, want 404", result.StatusCode)
	}
}
