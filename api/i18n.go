package main

import (
	"fmt"
	"net/http"
	"strings"
)

const defaultLocale = "en"

type messageKey string

const (
	msgMissingDates         messageKey = "err.capacity.missing_dates"
	msgInvalidDate          messageKey = "err.capacity.invalid_date"
	msgFromAfterTo          messageKey = "err.capacity.from_after_to"
	msgRangeExceedsMaxWeeks messageKey = "err.capacity.range_too_large"
	msgInvalidOverOnly      messageKey = "err.capacity.invalid_over_allocated"
	msgInvalidLimit         messageKey = "err.capacity.invalid_limit"
	msgInvalidOffset        messageKey = "err.capacity.invalid_offset"
	msgCapacityLoadFailed   messageKey = "err.capacity.load_failed"
	msgInvalidPersonID      messageKey = "err.person.invalid_id"
	msgInvalidJSONBody      messageKey = "err.person.invalid_json"
	msgMultipleJSONObjects  messageKey = "err.person.multiple_json_objects"
	msgWeeklyHoursRequired  messageKey = "err.person.weekly_hours_required"
	msgHoursOutOfRange      messageKey = "err.person.hours_out_of_range"
	msgPersonNotFound       messageKey = "err.person.not_found"
	msgCapacityConflict     messageKey = "err.person.conflict"
	msgPersonUpdateFailed   messageKey = "err.person.update_failed"
)

var messageCatalog = map[string]map[messageKey]string{
	"en": {
		msgMissingDates:         "from and to query parameters are required (YYYY-MM-DD)",
		msgInvalidDate:          "%s must be a valid YYYY-MM-DD date",
		msgFromAfterTo:          "from must not be after to",
		msgRangeExceedsMaxWeeks: "date range exceeds maximum of %d weeks",
		msgInvalidOverOnly:      "overAllocatedOnly must be true or false",
		msgInvalidLimit:         "limit must be between 1 and %d",
		msgInvalidOffset:        "offset must be a non-negative integer",
		msgCapacityLoadFailed:   "failed to load capacity",
		msgInvalidPersonID:      "person id must be a positive integer",
		msgInvalidJSONBody:      "request body must be valid JSON with weeklyHours",
		msgMultipleJSONObjects:  "request body must contain a single JSON object",
		msgWeeklyHoursRequired:  "weeklyHours is required",
		msgHoursOutOfRange:      "%s must be between 0 and %.0f",
		msgPersonNotFound:       "person not found",
		msgCapacityConflict:     "weekly hours were updated by another session; refresh and try again",
		msgPersonUpdateFailed:   "failed to update person",
	},
}

type localizedError struct {
	key  messageKey
	args []any
}

func (e *localizedError) Error() string {
	return localize(defaultLocale, e.key, e.args...)
}

func newLocalizedError(key messageKey, args ...any) error {
	return &localizedError{key: key, args: args}
}

func resolveLocale(acceptLanguage string) string {
	for _, part := range strings.Split(acceptLanguage, ",") {
		tag, _, _ := strings.Cut(strings.TrimSpace(part), ";")
		primary, _, _ := strings.Cut(strings.ToLower(strings.TrimSpace(tag)), "-")
		if _, ok := messageCatalog[primary]; ok {
			return primary
		}
	}
	return defaultLocale
}

func localize(locale string, key messageKey, args ...any) string {
	bundle, ok := messageCatalog[locale]
	if !ok {
		bundle = messageCatalog[defaultLocale]
	}
	template, ok := bundle[key]
	if !ok {
		return string(key)
	}
	if len(args) == 0 {
		return template
	}
	return fmt.Sprintf(template, args...)
}

func writeLocalizedError(writer http.ResponseWriter, request *http.Request, status int, err error) {
	locale := resolveLocale(request.Header.Get("Accept-Language"))
	writer.Header().Set("Content-Language", locale)

	if locErr, ok := err.(*localizedError); ok {
		writeJSON(writer, status, map[string]string{
			"code":  string(locErr.key),
			"error": localize(locale, locErr.key, locErr.args...),
		})
		return
	}

	writeError(writer, status, err.Error())
}

func writeLocalizedKeyError(
	writer http.ResponseWriter,
	request *http.Request,
	status int,
	key messageKey,
	args ...any,
) {
	writeLocalizedError(writer, request, status, newLocalizedError(key, args...))
}
