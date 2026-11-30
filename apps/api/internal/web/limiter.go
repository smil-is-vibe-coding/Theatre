package web

import (
	"sync"
	"time"
)

// Limiter allows a number of events in any period of time. It covers all users together, so
// it limits the total cost, and can't be avoided by pretending to be someone else.
type Limiter struct {
	mu     sync.Mutex
	limit  int
	period time.Duration
	recent []time.Time
	now    func() time.Time
}

// NewLimiter returns a limiter that nothing has used yet.
func NewLimiter(limit int, period time.Duration) *Limiter {
	return &Limiter{limit: limit, period: period, now: time.Now}
}

// Allow reports whether there is room for another event, and counts it if there is.
func (l *Limiter) Allow() bool {
	l.mu.Lock()
	defer l.mu.Unlock()
	now := l.now()
	for len(l.recent) > 0 && now.Sub(l.recent[0]) >= l.period {
		l.recent = l.recent[1:]
	}
	if len(l.recent) >= l.limit {
		return false
	}
	l.recent = append(l.recent, now)
	return true
}
