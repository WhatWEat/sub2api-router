package repository

import (
	"context"
	"errors"
)

// The decision is atomic per source group, shared across workers and restarts.
func (r *accountRepository) LocalPeakActive(ctx context.Context, group int64) (bool, error) {
	rows, err := r.sql.QueryContext(ctx, "SELECT local_peak.route($1::bigint)", group)
	if err != nil {
		return false, err
	}
	defer rows.Close()
	if !rows.Next() {
		if rows.Err() != nil {
			return false, rows.Err()
		}
		return false, errors.New("missing local peak decision")
	}
	var pro bool
	if err = rows.Scan(&pro); err != nil {
		return false, err
	}
	return pro, rows.Err()
}
