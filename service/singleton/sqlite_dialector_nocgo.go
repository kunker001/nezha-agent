//go:build !cgo && (!agentcompat || !linux)

package singleton

import (
	"github.com/glebarez/sqlite"
	"gorm.io/gorm"
)

func openSQLiteDialector(path string) gorm.Dialector {
	return sqlite.Open(path)
}
